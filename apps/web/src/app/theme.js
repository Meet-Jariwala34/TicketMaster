export const currentTheme=()=>document.documentElement.classList.contains('dark');
export function applyTheme(dark) {
  document.documentElement.classList.toggle('dark',dark);
  try {localStorage.theme=dark?'dark':'light';} catch { /* Tab only */ }
}
