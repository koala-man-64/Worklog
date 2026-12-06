import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

/**
 * A button that opens a small panel under it, named `label` for assistive technology. The panel
 * lines up with the button's `align` edge, or the other one where that would leave the window. It
 * closes on Escape, which returns focus to the button, on a click outside it, and when `children`
 * calls the `close` it is given.
 */
export function Popover({
  label,
  button,
  buttonLabel,
  className = "",
  buttonClassName = "",
  align = "start",
  children,
}: {
  label: string;
  button: ReactNode;
  /** The button's accessible name, where its text alone would not say enough. */
  buttonLabel?: string;
  className?: string;
  buttonClassName?: string;
  align?: "start" | "end";
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState(align);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open) {
      setSide(align);
      return;
    }
    const box = panel.current?.getBoundingClientRect();
    // One flip at most: a panel wider than the window stays on the other side.
    if (!box?.width || side !== align) return;
    if (side === "end" && box.left < 0) setSide("start");
    if (side === "start" && box.right > document.documentElement.clientWidth)
      setSide("end");
  }, [open, side, align]);
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);
  return (
    <div className={"popover-wrap " + className} ref={wrap}>
      <button
        type="button"
        ref={trigger}
        className={buttonClassName}
        aria-label={buttonLabel}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen(!open)}
      >
        {button}
      </button>
      {open && (
        <div
          ref={panel}
          className={"popover-panel" + (side === "end" ? " align-end" : "")}
          role="dialog"
          aria-label={label}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

/**
 * How many of a row's items fit on its one line, leaving `reserve` pixels for the control after
 * them that lists the rest. The items are the row's children marked `data-fit`; one past the count
 * should be drawn out of the flow (`.fit-hidden`), where it keeps the width this measures. It
 * measures again when the row resizes or `signature` (the items' text) changes. Without a layout
 * (jsdom) every item fits.
 */
export function useFitted(
  row: RefObject<HTMLElement | null>,
  total: number,
  reserve: number,
  signature = "",
) {
  const [fitted, setFitted] = useState(total);
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    const measure = () => {
      const items = [
        ...element.querySelectorAll<HTMLElement>(":scope > [data-fit]"),
      ];
      const widths = items.map((item) => item.offsetWidth);
      const available = element.clientWidth;
      if (!available || widths.every((width) => width === 0)) {
        setFitted(items.length);
        return;
      }
      const gap = parseFloat(getComputedStyle(element).columnGap) || 0;
      const all = widths.reduce((sum, width) => sum + width, 0);
      if (all + gap * (widths.length - 1) <= available) {
        setFitted(items.length);
        return;
      }
      let used = 0;
      let count = 0;
      for (const width of widths) {
        const next = used + (count ? gap : 0) + width;
        if (next + gap + reserve > available) break;
        used = next;
        count += 1;
      }
      setFitted(count);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [row, total, reserve, signature]);
  return Math.min(fitted, total);
}
