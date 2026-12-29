/** Own only the pendant sentinel, independently of any running job. */
export function keepScreen() {
  let version = 0;
  let lock: WakeLockSentinel | undefined;
  const drop = () => {
    version++;
    void lock?.release().catch(() => {});
    lock = undefined;
  };
  const update = async () => {
    drop();
    if (document.visibilityState !== 'visible' || !navigator.wakeLock) return;
    const current = version;
    try {
      const grant = await navigator.wakeLock.request('screen');
      if (current === version) lock = grant;
      else await grant.release();
    } catch {
      // Permission and power-saving policy never gate watching.
    }
  };
  document.addEventListener('visibilitychange', update);
  void update();
  return () => {
    document.removeEventListener('visibilitychange', update);
    drop();
  };
}
