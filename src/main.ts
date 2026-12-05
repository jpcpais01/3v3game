import './ui/style.css';
const q = new URLSearchParams(location.search);
if (q.has('dev')) import('./devtest').then((m) => m.devtest());
else import('./game/game').then(({ Game }) => new Game().boot());
