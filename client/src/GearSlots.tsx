import { useRef, useState, type PointerEvent } from "react";
import { handSlots, loadoutLimit, type Slot } from "../../shared/src/gear";

const icons = {
  sword: <>
    <path fill="#d7e6eb" d="M13 32 32 9 41 6 39 15 17 35Z"/>
    <path fill="#8fa9b3" d="M15 34 41 6 39 15 17 35Z"/>
    <path stroke="#a7744a" strokeWidth="5" d="M6 42 16 32"/>
    <path stroke="#efc36f" strokeWidth="4" d="M8 25 23 40M4 39 9 44"/>
  </>,
  spear: <>
    <path stroke="#bf8c58" strokeWidth="4" d="M5 43 33 15"/>
    <path fill="#d7e6eb" d="M27 17 31 9 44 4 39 17 31 21Z"/>
    <path fill="#829ca6" d="M29 19 44 4 39 17 31 21Z"/>
    <path stroke="#edc15f" strokeWidth="4" d="M25 18 30 23"/>
  </>,
  shield: <>
    <path fill="#904b33" stroke="#e4b96a" strokeWidth="3" d="M8 7H40V22Q40 36 24 43Q8 36 8 22Z"/>
    <path fill="#693627" d="M24 9H38V22Q38 34 24 41Z"/>
    <circle cx="24" cy="22" r="6" fill="#f4ca79"/>
  </>,
};

type Props = {
  slots: Slot[];
  disabled: boolean;
  move: (from: number, to: number) => void;
};

export function GearSlots({ slots, disabled, move }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<number>();
  const [drag, setDrag] = useState<{ from: number; x: number; y: number; over: number }>();
  const moved = useRef(false);
  const start = useRef<{ from: number; x: number; y: number } | null>(null);
  const hands = handSlots(slots.slice(0, loadoutLimit));

  function target(event: PointerEvent) {
    const element = document.elementFromPoint(event.clientX, event.clientY);
    if (!element || !root.current?.contains(element)) return -1;
    const slot = element.closest<HTMLElement>("[data-slot]");
    return slot ? Number(slot.dataset.slot) : undefined;
  }

  function grid(offset: number, end: number) {
    return <div className="gear-grid">
      {slots.slice(offset, end).map((item, i) => {
        const index = offset + i;
        const hand = hands.indexOf(index);
        const action = hand === 0 ? "LMB" : hand === 1 ? "RMB" : "";
        const label = offset ? "Stash " + (i + 1) : "Slot " + (i + 1);
        const title = [label, item || "empty", action].filter(Boolean).join(" · ");
        return <button type="button" key={index} data-slot={index} disabled={disabled}
          title={title} aria-label={title} aria-pressed={selected === index}
          className={drag?.over === index ? "over" : ""}
          onPointerDown={event => {
            moved.current = false;
            if (!item || event.button !== 0 || !event.isPrimary) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            start.current = { from: index, x: event.clientX, y: event.clientY };
          }}
          onPointerMove={event => {
            const origin = start.current;
            if (!origin || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
            if (!drag && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) < 5) return;
            moved.current = true;
            setDrag({ from: index, x: event.clientX, y: event.clientY, over: target(event) ?? index });
          }}
          onPointerUp={event => {
            if (!drag) return;
            const to = target(event);
            setSelected(undefined);
            if (to !== undefined && to !== index) move(index, to);
          }}
          onLostPointerCapture={() => { start.current = null; setDrag(undefined); }}
          onClick={event => {
            if (event.detail && moved.current) return;
            if (selected !== undefined && selected !== index) {
              move(selected, index);
              setSelected(undefined);
            } else setSelected(item && selected === undefined ? index : undefined);
          }}
          onKeyDown={event => {
            if (event.key === "Escape") setSelected(undefined);
            if (item && event.key === "Delete") move(index, -1);
          }}>
          {item && <svg viewBox="0 0 48 48" aria-hidden="true">{icons[item]}</svg>}
          {action && <small>{action}</small>}
        </button>;
      })}
    </div>;
  }

  const dragged = drag && slots[drag.from];
  return <div ref={root} className="gear-slots">
    {grid(0, loadoutLimit)}
    {slots.length > loadoutLimit && <>
      <h3>Stash</h3>
      {grid(loadoutLimit, slots.length)}
    </>}
    {drag && dragged && <svg className="gear-ghost" viewBox="0 0 48 48"
      style={{ left: drag.x, top: drag.y }}>{icons[dragged]}</svg>}
  </div>;
}
