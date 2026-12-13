import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"

/**
 * Routescape buttons: a slightly rounded rectangle (radius-md, 6px), 44px tall (36px only in dense toolbars). Side
 * padding is optical (`optical-pad`, index.css): the top padding plus the line box's empty space above the capitals, and
 * an icon at either end sits as far from the side as from the top. Hover: solid fills drop to 90%, links thicken their underline and fade to 80%, ghost and outline fill with `accent`, glass takes
 * `glass-tint`. Pressed: squeezes to .97 and springs back, without overshoot (`pressable`, index.css). Disabled: 50%. Focus: the global 2px ring, 2px offset.
 */
const buttonVariants = cva(
  "group/button inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-md border border-transparent bg-clip-padding text-[15px] leading-5 font-bold whitespace-nowrap pressable optical-pad [--icon:18px] select-none disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-[18px]",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground shadow-sm hover:opacity-90",
        brand: "bg-brand text-brand-foreground shadow-sm hover:opacity-90",
        outline:
          "border-input bg-transparent text-foreground hover:bg-accent hover:text-accent-foreground aria-expanded:bg-accent",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-accent aria-expanded:bg-accent",
        ghost:
          "text-foreground hover:bg-accent hover:text-accent-foreground aria-expanded:bg-accent",
        destructive:
          "bg-destructive text-destructive-foreground shadow-sm hover:opacity-90",
        link: "h-auto! px-1! text-brand-ink underline underline-offset-3 hover:decoration-2 hover:opacity-80",
        glass:
          "glass-row text-foreground shadow-glass backdrop-blur-[var(--glass-blur)] backdrop-saturate-[var(--glass-saturate)] hover:bg-[linear-gradient(var(--glass-tint),var(--glass-tint))]",
      },
      size: {
        default: "h-11 px-(--pad-x) [--pad-y:12px]",
        xs: "h-8 gap-1 px-(--pad-x) text-[13px] [--icon:16px] [--pad-y:6px] [&_svg:not([class*='size-'])]:size-4",
        sm: "h-9 gap-1.5 px-(--pad-x) text-[13px] [--icon:16px] [--pad-y:8px] [&_svg:not([class*='size-'])]:size-4",
        lg: "h-[52px] px-(--pad-x) text-base [--pad-y:16px]",
        icon: "size-11",
        "icon-xs": "size-8 [&_svg:not([class*='size-'])]:size-4",
        "icon-sm": "size-9",
        "icon-lg": "size-[52px]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
