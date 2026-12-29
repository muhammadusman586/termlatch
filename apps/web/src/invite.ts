const shape = /^#[A-Za-z0-9_-]{43}$/;

export function takeInvite(): string | undefined {
  const fragment = location.hash;
  if (location.href.includes("#")) {
    history.replaceState(null, "", location.pathname + location.search);
  }
  return shape.test(fragment) ? fragment.slice(1) : undefined;
}

export const firstInvite = takeInvite();
