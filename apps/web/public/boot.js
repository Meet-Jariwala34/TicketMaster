// Runs before the first paint, including on deep links and hard refreshes.
(() => {
  const root=document.documentElement;
  let dark=matchMedia('(prefers-color-scheme: dark)').matches;
  try {
    const stored=localStorage.getItem('theme');
    if (stored) dark=stored==='dark';
  } catch { /* The browser may block storage. */ }
  root.classList.toggle('dark',dark);
  // Recovery for an interrupted download or stale asset URL.
  window.setTimeout(()=>{
    const retry=document.getElementById('retry-launch');
    if (retry) retry.hidden=false;
  },12000);
})();
