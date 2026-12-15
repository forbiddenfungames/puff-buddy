/** The surrounding heading or control supplies the accessible name. */
export function AppLogo({ size = 24, className = '' }: { size?: number; className?: string }) {
  return (
    <img
      className={`app-logo ${className}`.trim()}
      src="./puff-buddy.svg"
      alt=""
      width={size}
      height={size}
      draggable={false}
    />
  )
}
