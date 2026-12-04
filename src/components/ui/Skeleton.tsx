import React from 'react';

interface SkeletonProps {
  className?: string;
}

export const Skeleton: React.FC<SkeletonProps> = ({ className = 'h-4 w-full' }) => (
  <div
    aria-hidden="true"
    className={`skeleton-shimmer rounded-lg ${className}`}
  />
);

export const TimelineSkeleton: React.FC = () => (
  <div
    role="status"
    aria-label="Loading planned timeline"
    className="surface-card p-6 space-y-5"
  >
    <div className="flex flex-wrap items-center justify-between gap-4">
      <Skeleton className="h-8 w-52 rounded-xl" />
      <div className="flex items-center gap-2">
        <Skeleton className="h-10 w-40 rounded-xl" />
        <Skeleton className="h-10 w-24 rounded-xl" />
        <Skeleton className="h-10 w-48 rounded-xl" />
      </div>
    </div>
    <div className="space-y-3 pt-2">
      {Array.from({ length: 5 }).map((_, idx) => (
        <div key={idx} className="grid grid-cols-12 gap-3 items-center">
          <div className="col-span-3 flex items-center gap-3">
            <Skeleton className="w-9 h-9 rounded-full shrink-0" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-3.5 w-28" />
              <Skeleton className="h-3 w-20" />
            </div>
          </div>
          <div className="col-span-9">
            <Skeleton className="h-11 w-full rounded-xl" />
          </div>
        </div>
      ))}
    </div>
  </div>
);

export const CardListSkeleton: React.FC<{ rows?: number }> = ({ rows = 3 }) => (
  <div role="status" aria-label="Loading items" className="space-y-3 p-1">
    {Array.from({ length: rows }).map((_, idx) => (
      <div
        key={idx}
        className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-4 space-y-2.5"
      >
        <div className="flex items-center justify-between gap-3">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-5 w-16 rounded-full" />
        </div>
        <Skeleton className="h-3 w-56" />
        <div className="flex items-center gap-2 pt-1">
          <Skeleton className="h-6 w-24 rounded-lg" />
          <Skeleton className="h-6 w-20 rounded-lg" />
        </div>
      </div>
    ))}
  </div>
);
