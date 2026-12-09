/** Same loading screen as the static one in index.html, so the hand-off to React doesn't flash blank. */
export function Splash() {
  return (
    <div className="splash" role="status" aria-label="Loading SLP Planner">
      <img src="./icon.png" alt="" />
      SLP Planner
      <div className="splash-dots">
        <i />
        <i />
        <i />
      </div>
    </div>
  );
}
