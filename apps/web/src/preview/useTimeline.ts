import { useEffect, useMemo, useState } from 'preact/hooks';
import { buildTimeline, prepareTimeline, programmedTiming, type SegmentList, type Timeline, type TimingProvider } from '@synthetos/gcode-view';

interface Source {
  readonly segments: SegmentList;
  readonly feeds: Float32Array;
  readonly timing: TimingProvider | null;
  readonly rapidMmPerMin: number | undefined;
}

/** Only Play waits for large timelines. Replacing a file or changing the rapid rate
 * invalidates the old timeline immediately, before effect cleanup runs. */
export function useTimeline(source: Source | null): Timeline | null {
  const ready = useMemo(() => {
    if (source === null) return null;
    const { segments, timing, feeds, rapidMmPerMin } = source;
    if (timing === null && segments.kinds.length + segments.lineToVertex.length > 32_768) return null;
    return buildTimeline((timing ?? programmedTiming(feeds, rapidMmPerMin)).durations(segments));
  }, [source]);
  const [prepared, setPrepared] = useState<{ source: Source; timeline: Timeline } | null>(null);
  useEffect(() => {
    if (source === null || ready !== null) return;
    const controller = new AbortController();
    const { signal } = controller;
    void prepareTimeline(source.segments, source.feeds, source.rapidMmPerMin, { signal, budgetMs: 3 }).then(
      timeline => { if (!signal.aborted) setPrepared({ source, timeline }); },
      error => { if (!signal.aborted) throw error; },
    );
    return () => {
      controller.abort();
      setPrepared(null);
    };
  }, [source, ready]);
  return ready ?? (prepared?.source === source ? prepared.timeline : null);
}
