/** The HomeGrid mark, linking home. `markOnly` leaves the name to a heading next to it. */
export function Brand({ markOnly = false }: { markOnly?: boolean }) {
  return (
    <a
      href="/"
      className={"brand" + (markOnly ? " mark-only" : "")}
      aria-label="HomeGrid home"
    >
      <span className="brand-mark">
        <i />
        <i />
        <i />
        <i />
      </span>
      {!markOnly && "HomeGrid"}
    </a>
  );
}
