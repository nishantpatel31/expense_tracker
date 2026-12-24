/* Apply the saved theme before first paint (classic script so it runs before the page shows). */
try { if (localStorage.getItem('theme') === 'dark') document.documentElement.classList.add('dark'); } catch (e) { /* storage unavailable */ }
