// Shader warm-up for the city, run while the loader scene is still on screen.
// Effects registers how the current tier draws the city (its scene pass, with the
// extra outputs of the high tier); World's ReadySignal awaits it before reporting 100%,
// so the arrival does not stall on a compile at the handover.

type Warm = () => Promise<void>;

export const cityWarm: { run: Warm | null } = { run: null };
