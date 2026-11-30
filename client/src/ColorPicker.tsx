import { useId, useRef, useState } from "react";

const palette = [
  "#ffffff", "#aaaaaa", "#595959", "#202020", "#b7353b", "#df7545",
  "#ebbd4d", "#a7bd52", "#369b72", "#318f9b", "#426eb2", "#79549e",
];
const hexColor = /^#[\da-f]{6}$/i;

export function ColorPicker({ label, color, onChange, name }: {
  label: string;
  color: string;
  onChange: (color: string) => void;
  name?: string;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const [hex, setHex] = useState(color);

  return (
    <div className="color-picker">
      <span id={id + "-label"}>{label}</span>
      {name && <input type="hidden" name={name} value={color} />}
      <button type="button" className="color-picker-trigger" aria-labelledby={id + "-label"}
        popoverTarget={id} style={{ backgroundColor: color }}
        onClick={event => {
          const popover = panel.current;
          if (!popover || popover.matches(":popover-open")) return;
          setHex(color);
          const { left, right, top } = event.currentTarget.getBoundingClientRect();
          popover.style.setProperty("--picker-left", `${left - 8}px`);
          popover.style.setProperty("--picker-right-of-trigger", `${right + 8}px`);
          popover.style.setProperty("--picker-top", `${top}px`);
          popover.classList.toggle("color-picker-narrow", left < 225);
          popover.classList.toggle("color-picker-beside",
            left < 225 && top < 160 && window.innerWidth - right >= 225);
        }} />
      <div ref={panel} id={id} popover="auto" className="color-picker-panel" role="group" aria-label={label}>
        <div className="color-picker-palette">
          {palette.map(swatch => (
            <button key={swatch} type="button" aria-label={swatch} aria-pressed={color === swatch}
              style={{ backgroundColor: swatch }} onClick={() => {
                onChange(swatch);
                panel.current?.hidePopover();
              }} />
          ))}
        </div>
        <label>
          Custom color
          <input type="color" value={color} onChange={event => {
            const value = event.target.value;
            setHex(value);
            onChange(value);
          }} />
        </label>
        <label>
          Hex color
          <input value={hex} maxLength={7} spellCheck={false} onChange={event => {
            const value = event.target.value;
            setHex(value);
            if (hexColor.test(value)) onChange(value.toLowerCase());
          }} onKeyDown={event => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            if (hexColor.test(hex)) panel.current?.hidePopover();
          }} />
        </label>
      </div>
    </div>
  );
}
