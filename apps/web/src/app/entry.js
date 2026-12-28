// Keep the app stylesheet out of the critical path for the HTML loading screen.
// Vite loads the CSS alongside React and applies it before rendering the app.
import('./main.jsx').catch(()=>{
  document.getElementById('retry-launch').hidden=false;
});
