// Timers for the app page. Chrome slows down setTimeout in hidden tabs, and SYP
// jobs are meant to run in the background; timers inside a worker keep pace.
const timers = new Map();
self.onmessage = ({ data: { id, ms } }) => {
  if (ms === undefined) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    return;
  }
  timers.set(
    id,
    setTimeout(() => {
      timers.delete(id);
      self.postMessage(id);
    }, ms),
  );
};
