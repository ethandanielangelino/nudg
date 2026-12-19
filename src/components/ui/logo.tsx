import { cn } from "@/lib/utils";

/*
 * The nudg logo, drawn from the brand identity sheet: a persimmon pill leaning
 * into an "n" and giving it a gentle push forward. Everything except the pill
 * uses currentColor, so it works on light and dark surfaces.
 */
const PILL = "M33 206 61 129";
const ARCH = "M104.5 206 147.1 88.9A85 85 0 0 1 312 118V206";
const LETTERS = "M927.8 4.4C927.7 4.6 927.6 24.3 927.6 48.4C927.6 74.8 927.4 92.3 927.2 92.4C926.9 92.6 925.6 91.4 924.2 89.8C901.3 63.8 856.7 62.6 828.4 87.4C788 122.7 790.3 196.3 832.8 227.7C862.3 249.5 904.5 245.7 926.3 219.2C928.4 216.6 928.5 217 928.7 227.7L928.8 237.7 947.6 237.7L966.5 237.7 966.7 121.5C966.9 57.5 966.8 5 966.6 4.7C966.3 4.1 928.3 3.9 927.8 4.4M520.9 70.1C506.1 71.9 492.5 79.3 483.1 90.6C479.7 94.6 479.8 94.7 479.5 83.7L479.3 74.1 460.4 74.1L441.5 74.1 441.5 155.9L441.5 237.7 461.1 237.7L480.7 237.7 481 188.7C481.2 136.3 481.1 138.8 483.5 131.2C490.1 109.9 513.3 99.4 533.2 108.7C541.3 112.6 546.2 118.6 549.3 128.8C551.3 135.6 551.3 135.5 551.6 187.5L551.9 237.7 571.5 237.7L591.1 237.7 591.2 186.3C591.3 133.2 591.2 126.5 589.4 118C582.9 85.3 555.1 65.9 520.9 70.1M1061.4 70C1020.6 75.2 993.8 108.5 993.9 153.8C994 177 999.5 193.7 1012.4 209.6C1039.2 242.7 1090.8 246.1 1116.3 216.4C1120.1 212 1120 212 1120 222.8C1120 248.8 1113.9 262 1097.9 270.2C1074.9 282 1046.1 275.1 1030.7 254.1C1027.7 249.9 1028 249.9 1022.4 253.4C1019.7 255.1 1013.1 259.1 1007.7 262.4C996.6 269 997.1 268.3 1000.2 272.9C1015.9 296.6 1039.5 308.8 1071.1 309.5C1120.3 310.7 1152.6 284.9 1158.5 239.7C1159.1 234.9 1159.2 223.3 1159.2 154L1159.2 73.8 1140.3 73.8L1121.5 73.8 1121.4 83.6C1121.2 95 1121.4 94.8 1116.9 89.7C1104.1 74.9 1082.8 67.3 1061.4 70M624.2 74.1C623.6 74.6 623.8 175.2 624.3 182.9C626.8 219.6 649.2 241.4 684.4 241.5C704.8 241.5 719.6 235.1 730.9 221.2C734.8 216.4 734.9 216.5 734.5 227.6C734.2 235.4 734.2 236.9 734.8 237.4C735.3 237.8 740 238 753.8 237.9L772.2 237.7 772.3 155.8L772.4 73.8 752.7 73.9L733 74.1 732.8 123.6C732.6 160.5 732.4 173.7 731.9 175.2C727.9 190 722.6 197.4 712.5 202.3C693.3 211.6 673.3 204.9 666.5 186.8C663.6 179 663.8 182.7 663.5 125.9L663.2 74.1 643.9 73.9C633.2 73.9 624.3 74 624.2 74.1M879 105C850.4 108.3 832.9 139.4 841.4 171.7C853.4 217.5 913.9 218.1 926.3 172.6C936.5 135.4 912.5 101.2 879 105M1069.6 105.3C1023 113.3 1020.5 189.5 1066.5 200.8C1091.8 207 1116.1 189.6 1120.1 162.5C1125.1 128.1 1100.3 100 1069.6 105.3";

function Symbol({ nudge }: { nudge: boolean }) {
  return (
    <g fill="none" strokeWidth="66" strokeLinecap="round" strokeLinejoin="round">
      <path d={PILL} stroke="var(--brand-signal)" className={cn(nudge && "nudge-pill")} />
      <path d={ARCH} stroke="currentColor" className={cn(nudge && "nudge-arch")} />
    </g>
  );
}

/** Symbol and name together. Size it with a text-size class. */
export function Wordmark({ className, pulse = false }: { className?: string; pulse?: boolean }) {
  return (
    <span className={cn("flex w-fit shrink-0 items-center", className)}>
      <svg viewBox="0 0 1160 310" role="img" aria-label="nudg" className="block h-[1.2em] w-auto overflow-visible">
        <Symbol nudge={pulse} />
        <path d={LETTERS} fill="currentColor" fillRule="evenodd" />
      </svg>
    </span>
  );
}

/** The app icon: the symbol on a midnight tile. Size it with height and width classes. */
export function BrandMark({ className, pulse = false }: { className?: string; pulse?: boolean }) {
  return (
    <span aria-hidden="true" className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-[24%] bg-[#0b101d] text-[#faf8f4] dark:ring-1 dark:ring-white/15", className)}>
      <svg viewBox="0 0 345 239" className="block w-[67%] overflow-visible"><Symbol nudge={pulse} /></svg>
    </span>
  );
}
