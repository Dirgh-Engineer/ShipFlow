import { Slot } from "radix-ui";
import { cva } from "class-variance-authority";
import type { ComponentProps } from "react";
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-colors disabled:opacity-50",
  {
    variants: {
      variant: {
        default: "bg-blue-600 hover:bg-blue-700 text-white",
        outline:
          "border border-slate-200 bg-white hover:bg-slate-50 text-slate-700",
      },
    },
  },
);
export function Button({
  asChild,
  variant = "default",
  className = "",
  ...props
}: ComponentProps<"button"> & {
  asChild?: boolean;
  variant?: "outline" | "default";
}) {
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      className={buttonVariants({ variant }) + " btn " + className}
      {...props}
    />
  );
}
