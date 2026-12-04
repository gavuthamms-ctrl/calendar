import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const VALID_CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AUD', 'CAD', 'SGD'] as const;
const VALID_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
const VALID_FREQUENCIES = [
  'none',
  'daily',
  'weekly',
  'monthly',
  'quarterly',
  'half-yearly',
  'yearly',
  'custom',
] as const;

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  /**
   * POST /api/assistant/parse
   * Parses natural language ("pay rent 18000 on the 5th every month") into a structured
   * MyReminder draft using Gemini `gemini-4-hydrogen` structured JSON output.
   * The frontend ALWAYS displays a confirmation preview before saving to Firestore.
   */
  app.post('/api/assistant/parse', async (req, res) => {
    try {
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
      const todayIso =
        typeof req.body?.todayIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.todayIso)
          ? req.body.todayIso
          : new Date().toISOString().slice(0, 10);
      const timezone =
        typeof req.body?.timezone === 'string' && req.body.timezone.trim().length > 0
          ? req.body.timezone.trim().slice(0, 64)
          : 'Asia/Kolkata';
      const defaultCurrency = VALID_CURRENCIES.includes(req.body?.currency)
        ? (req.body.currency as (typeof VALID_CURRENCIES)[number])
        : 'INR';
      const defaultTime =
        typeof req.body?.defaultTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(req.body.defaultTime)
          ? req.body.defaultTime
          : '09:00';
      const categories: string[] = Array.isArray(req.body?.categories)
        ? req.body.categories.filter((c: unknown): c is string => typeof c === 'string').slice(0, 40)
        : ['EMI and Loans', 'Electricity Bills', 'Subscriptions', 'Personal Activities', 'Other'];

      if (!prompt || prompt.length < 2) {
        res.status(400).json({ error: 'Please enter a reminder instruction to parse.' });
        return;
      }
      if (prompt.length > 500) {
        res.status(400).json({ error: 'Prompt is too long (maximum 500 characters).' });
        return;
      }

      const ai = createGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            'Assistant AI key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable natural-language parsing.',
        });
        return;
      }

      const systemInstruction = [
        'You are the scheduling parser for MyReminder, a personal calendar, bills, and reminders platform.',
        `Today's date is ${todayIso} in timezone ${timezone}.`,
        `Default currency is ${defaultCurrency}. Default reminder time is ${defaultTime}.`,
        `Available categories: ${categories.join(', ')}. Choose the closest matching category or "Other".`,
        'Convert the user request into a clean, structured reminder object.',
        'Rules:',
        '- dueDate MUST be a real calendar date in YYYY-MM-DD format.',
        '- If the user mentions a day of month (e.g. "on the 5th every month"), pick the next upcoming occurrence on or after todayIso.',
        '- dueTime MUST be 24-hour HH:mm (use defaultTime if not specified).',
        '- Set isPayment=true when the user mentions paying, rent, bill, EMI, loan, premium, tax, subscription, recharge, or an amount.',
        '- Set amount=0 when no numeric amount is stated.',
        '- Choose priority carefully: urgent for immediate/overdue/critical bills, high for rent/EMI/insurance/tax/appointments, medium default, low for casual tasks.',
        '- Write a concise, friendly 1-sentence confirmation summary in assistantMessage.',
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING, description: 'Clear short reminder title (max 100 chars).' },
              description: { type: Type.STRING, description: 'Optional short context (max 240 chars).' },
              category: { type: Type.STRING, description: 'Best matching category name.' },
              isPayment: { type: Type.BOOLEAN, description: 'True if this involves a financial payment or bill.' },
              amount: { type: Type.NUMBER, description: 'Numeric amount, or 0 if not mentioned.' },
              currency: {
                type: Type.STRING,
                enum: [...VALID_CURRENCIES],
                description: 'ISO 4217 currency code.',
              },
              dueDate: { type: Type.STRING, description: 'Valid YYYY-MM-DD calendar date.' },
              dueTime: { type: Type.STRING, description: '24-hour HH:mm wall-clock time.' },
              priority: {
                type: Type.STRING,
                enum: [...VALID_PRIORITIES],
                description: 'Priority level.',
              },
              repeatFrequency: {
                type: Type.STRING,
                enum: [...VALID_FREQUENCIES],
                description: 'Recurrence cadence.',
              },
              customIntervalDays: {
                type: Type.INTEGER,
                description: 'Interval in days when repeatFrequency is custom, otherwise 0.',
              },
              notes: { type: Type.STRING, description: 'Optional notes.' },
              assistantMessage: {
                type: Type.STRING,
                description: 'Friendly 1-sentence confirmation summary for the user.',
              },
            },
            required: [
              'title',
              'category',
              'isPayment',
              'amount',
              'currency',
              'dueDate',
              'dueTime',
              'priority',
              'repeatFrequency',
              'customIntervalDays',
              'assistantMessage',
            ],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'The assistant returned an empty response. Please try again.' });
        return;
      }

      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      res.json({
        draft: {
          title: String(parsed.title || '').trim().slice(0, 140),
          description: String(parsed.description || '').trim().slice(0, 500),
          category: String(parsed.category || 'Other').trim().slice(0, 60),
          isPayment: Boolean(parsed.isPayment),
          amount:
            typeof parsed.amount === 'number' && Number.isFinite(parsed.amount) && parsed.amount >= 0
              ? Math.min(parsed.amount, 999_999_999)
              : 0,
          currency: VALID_CURRENCIES.includes(parsed.currency as (typeof VALID_CURRENCIES)[number])
            ? parsed.currency
            : defaultCurrency,
          dueDate:
            typeof parsed.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.dueDate)
              ? parsed.dueDate
              : todayIso,
          dueTime:
            typeof parsed.dueTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(parsed.dueTime)
              ? parsed.dueTime
              : defaultTime,
          priority: VALID_PRIORITIES.includes(parsed.priority as (typeof VALID_PRIORITIES)[number])
            ? parsed.priority
            : 'medium',
          repeatFrequency: VALID_FREQUENCIES.includes(
            parsed.repeatFrequency as (typeof VALID_FREQUENCIES)[number]
          )
            ? parsed.repeatFrequency
            : 'none',
          customIntervalDays:
            typeof parsed.customIntervalDays === 'number' && Number.isFinite(parsed.customIntervalDays)
              ? Math.max(0, Math.min(3650, Math.floor(parsed.customIntervalDays)))
              : 0,
          notes: String(parsed.notes || '').trim().slice(0, 500),
        },
        assistantMessage:
          typeof parsed.assistantMessage === 'string' && parsed.assistantMessage.trim()
            ? parsed.assistantMessage.trim()
            : 'Ready to save — review the details below and confirm.',
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to parse your reminder right now.';
      const status =
        /429|RESOURCE_EXHAUSTED/i.test(msg)
          ? 429
          : /403|401|API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)
            ? 503
            : 500;
      res.status(status).json({
        error:
          status === 429
            ? 'Assistant quota reached temporarily. Please wait a moment or add the reminder manually.'
            : status === 503
              ? 'Assistant API key error. Please verify GEMINI_API_KEY in Settings > Secrets.'
              : 'Could not interpret that request. Try phrasing like "Pay rent 18000 on the 5th every month".',
      });
    }
  });

  // Return JSON 404 for unknown /api/* routes instead of serving index.html
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MyReminder server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start MyReminder server:', err);
  process.exit(1);
});
