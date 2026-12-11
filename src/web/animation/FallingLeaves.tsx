import { DecorativeParticles } from "../motion/DecorativeParticles";

/** @deprecated Prefer DecorativeParticles; retained as a thin login-compatible alias. */
export function FallingLeaves({ paused }: { paused: boolean }) {
  return <DecorativeParticles slot="login.background" paused={paused} />;
}
