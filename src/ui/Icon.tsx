// One inline icon from icons.ts, in the text's colour. Decorative: the control that holds it names it.
import { ICONS, type IconName } from './icons';

export function Icon(props: { name: IconName; size?: number }) {
  return (
    <svg
      class="icon"
      width={props.size ?? 18}
      height={props.size ?? 18}
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d={ICONS[props.name]} />
    </svg>
  );
}
