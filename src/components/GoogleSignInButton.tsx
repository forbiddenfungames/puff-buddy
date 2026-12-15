export function GoogleSignInButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <button type="button" className="account-action google-sign-in" disabled={busy} aria-busy={busy} onClick={onClick}>
      {busy ? (
        <span className="account-action-face">Signing in…</span>
      ) : (
        <img alt="Sign in with Google" src="./google-sign-in.svg" width="180" height="40" />
      )}
    </button>
  )
}
