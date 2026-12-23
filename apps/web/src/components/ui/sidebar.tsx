"use client"

import * as React from "react"
import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"

import { usePersistentSidebarWidth } from "@/hooks/usePersistentSidebarWidth"
import {
  SIDEBAR_WIDTH_DEFAULT_PX,
  SIDEBAR_WIDTH_MIN_PX,
  SIDEBAR_WIDTH_MAX_PX,
} from "@/lib/sidebarWidthStorage"
import { useIsMobile } from "@/hooks/use-mobile"
import { useMultiColumnLayoutOptional } from "@/contexts/MultiColumnLayoutContext"
import { MultiColumnDragChip } from "@/components/MultiColumn/MultiColumnDragChip"
import { MultiColumnDropOverlay } from "@/components/MultiColumn/MultiColumnDropOverlay"
import { MultiColumnWorkspace } from "@/components/MultiColumn/MultiColumnWorkspace"
import { useSidebarMounted } from "@/hooks/useSidebarMounted"
import { cn } from "@/lib/utils"
import { appChromePaddingClassName } from "@/components/shared/appChromeStyles"
import { FloatingChromeSurface } from "@/components/shared/FloatingChromeSurface"
import { floatingGlassClasses } from "@/components/shared/floatingChromeStyles"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { PanelLeftIcon } from "lucide-react"

const SIDEBAR_COOKIE_NAME = "sidebar_state"
const SIDEBAR_COOKIE_MAX_AGE = 60 * 60 * 24 * 7
const SIDEBAR_WIDTH_MOBILE = "20rem"
const SIDEBAR_WIDTH_ICON = "3rem"
const SIDEBAR_KEYBOARD_SHORTCUT = "b"

/** Two-up tab picker above the subscriptions list. */
const SIDEBAR_GLASS_SEGMENTED =
  "grid grid-cols-2 gap-1 rounded-2xl border border-sidebar-border/80 bg-sidebar-accent/55 p-1 shadow-sm backdrop-blur-md dark:bg-sidebar-accent/35 dark:border-sidebar-border/55"

/** Square icon triggers in SidebarHeader / compact spots. */
const SIDEBAR_GLASS_ICON =
  "rounded-xl border border-sidebar-border/70 bg-sidebar-accent/55 shadow-sm backdrop-blur-md hover:border-sidebar-border hover:bg-sidebar-accent/80 hover:text-sidebar-accent-foreground dark:bg-sidebar-accent/35 dark:border-sidebar-border/55 dark:hover:border-sidebar-border dark:hover:bg-sidebar-accent/58"

/** Full-width dialog triggers embedded in submenu rows. */
const SIDEBAR_GLASS_ROW_ACTION =
  "flex h-[30px] min-h-[30px] w-full shrink-0 items-center justify-start gap-2 rounded-lg px-3 py-0 text-left text-sm font-medium text-sidebar-foreground hover:bg-sidebar-accent/65 hover:text-sidebar-accent-foreground dark:hover:bg-sidebar-accent/48"

type SidebarContextProps = {
  state: "expanded" | "collapsed"
  open: boolean
  setOpen: (open: boolean) => void
  openMobile: boolean
  setOpenMobile: (open: boolean) => void
  isMobile: boolean
  toggleSidebar: () => void
  sidebarWidthPx: number
  setSidebarWidthPx: React.Dispatch<React.SetStateAction<number>>
  sidebarResizing: boolean
  setSidebarResizing: (value: boolean) => void
}

const SidebarContext = React.createContext<SidebarContextProps | null>(null)

function useSidebar() {
  const context = React.useContext(SidebarContext)
  if (!context) {
    throw new Error("useSidebar must be used within a SidebarProvider.")
  }

  return context
}

function SidebarProvider({
  defaultOpen = true,
  defaultWidthPx = SIDEBAR_WIDTH_DEFAULT_PX,
  open: openProp,
  onOpenChange: setOpenProp,
  className,
  style,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  defaultOpen?: boolean
  defaultWidthPx?: number
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const isMobile = useIsMobile()
  const [openMobile, setOpenMobile] = React.useState(false)
  const [sidebarResizing, setSidebarResizing] = React.useState(false)
  const [sidebarWidthPx, setSidebarWidthPx] = usePersistentSidebarWidth(defaultWidthPx, sidebarResizing)

  // This is the internal state of the sidebar.
  // We use openProp and setOpenProp for control from outside the component.
  const [_open, _setOpen] = React.useState(defaultOpen)
  const open = openProp ?? _open
  const setOpen = React.useCallback(
    (value: boolean | ((value: boolean) => boolean)) => {
      const openState = typeof value === "function" ? value(open) : value
      if (setOpenProp) {
        setOpenProp(openState)
      } else {
        _setOpen(openState)
      }

      // This sets the cookie to keep the sidebar state.
      document.cookie = `${SIDEBAR_COOKIE_NAME}=${openState}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}`
    },
    [setOpenProp, open]
  )

  // Helper to toggle the sidebar.
  const toggleSidebar = React.useCallback(() => {
    return isMobile ? setOpenMobile((open) => !open) : setOpen((open) => !open)
  }, [isMobile, setOpen, setOpenMobile])

  // Adds a keyboard shortcut to toggle the sidebar.
  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === SIDEBAR_KEYBOARD_SHORTCUT &&
        (event.metaKey || event.ctrlKey)
      ) {
        event.preventDefault()
        toggleSidebar()
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [toggleSidebar])

  // We add a state so that we can do data-state="expanded" or "collapsed".
  // This makes it easier to style the sidebar with Tailwind classes.
  const state = open ? "expanded" : "collapsed"

  const contextValue = React.useMemo<SidebarContextProps>(
    () => ({
      state,
      open,
      setOpen,
      isMobile,
      openMobile,
      setOpenMobile,
      toggleSidebar,
      sidebarWidthPx,
      setSidebarWidthPx,
      sidebarResizing,
      setSidebarResizing,
    }),
    [
      state,
      open,
      setOpen,
      isMobile,
      openMobile,
      setOpenMobile,
      toggleSidebar,
      sidebarWidthPx,
      setSidebarWidthPx,
      sidebarResizing,
    ]
  )

  return (
    <SidebarContext.Provider value={contextValue}>
      <div
        data-slot="sidebar-wrapper"
        style={
          {
            "--sidebar-width": `${sidebarWidthPx}px`,
            "--sidebar-width-icon": SIDEBAR_WIDTH_ICON,
            ...style,
          } as React.CSSProperties
        }
        className={cn(
          "group/sidebar-wrapper flex min-h-[calc(100svh-var(--environment-banner-height,0px))] w-full min-w-0 has-data-[variant=inset]:bg-sidebar",
          sidebarResizing &&
            "[&_[data-slot=sidebar-gap]]:transition-none [&_[data-slot=sidebar-container]]:transition-none",
          className
        )}
        {...props}
      >
        {children}
      </div>
    </SidebarContext.Provider>
  )
}

function Sidebar({
  side = "left",
  variant = "sidebar",
  collapsible = "offcanvas",
  className,
  children,
  dir,
  ...props
}: React.ComponentProps<"div"> & {
  side?: "left" | "right"
  variant?: "sidebar" | "floating" | "inset"
  collapsible?: "offcanvas" | "icon" | "none"
}) {
  const { isMobile, state, openMobile, setOpenMobile } = useSidebar()
  const showMobileSidebar = useSidebarMounted() && isMobile

  if (collapsible === "none") {
    return (
      <div
        data-slot="sidebar"
        className={cn(
          "flex h-full w-(--sidebar-width) flex-col bg-sidebar text-sidebar-foreground",
          className
        )}
        {...props}
      >
        {children}
      </div>
    )
  }

  if (showMobileSidebar) {
    return (
      <Sheet open={openMobile} onOpenChange={setOpenMobile} {...props}>
        <SheetContent
          dir={dir}
          data-sidebar="sidebar"
          data-slot="sidebar"
          data-mobile="true"
          className={cn(
            "w-[min(92vw,var(--sidebar-width))] p-0 text-sidebar-foreground [&>button]:hidden",
            variant === "floating"
              ? `${floatingGlassClasses} data-[side=left]:inset-y-2 data-[side=right]:inset-y-2 data-[side=left]:left-2 data-[side=right]:right-2 data-[side=left]:h-[calc(100svh-1rem)] data-[side=right]:h-[calc(100svh-1rem)]`
              : "bg-sidebar"
          )}
          style={
            {
              "--sidebar-width": SIDEBAR_WIDTH_MOBILE,
            } as React.CSSProperties
          }
          side={side}
        >
          <SheetHeader className="sr-only">
            <SheetTitle>Sidebar</SheetTitle>
            <SheetDescription>Displays the mobile sidebar.</SheetDescription>
          </SheetHeader>
          <div className="flex h-full min-w-0 flex-col overflow-x-hidden">
            {children}
          </div>
        </SheetContent>
      </Sheet>
    )
  }

  return (
    <div
      className="group peer hidden text-sidebar-foreground md:block"
      data-state={state}
      data-collapsible={state === "collapsed" ? collapsible : ""}
      data-variant={variant}
      data-side={side}
      data-slot="sidebar"
    >
      {/* This is what handles the sidebar gap on desktop */}
      <div
        data-slot="sidebar-gap"
        className={cn(
          "relative w-(--sidebar-width) bg-transparent transition-[width] duration-200 ease-linear",
          "group-data-[collapsible=offcanvas]:w-0",
          "group-data-[side=right]:rotate-180",
          variant === "floating" || variant === "inset"
            ? "group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(8)))]"
            : "group-data-[collapsible=icon]:w-(--sidebar-width-icon)"
        )}
      />
      <div
        data-slot="sidebar-container"
        data-side={side}
        className={cn(
          "fixed bottom-0 top-[var(--environment-banner-height,0px)] z-10 hidden h-[calc(100svh-var(--environment-banner-height,0px))] w-(--sidebar-width) transition-[left,right,width] duration-200 ease-linear data-[side=left]:left-0 data-[side=left]:group-data-[collapsible=offcanvas]:left-[calc(var(--sidebar-width)*-1)] data-[side=right]:right-0 data-[side=right]:group-data-[collapsible=offcanvas]:right-[calc(var(--sidebar-width)*-1)] md:flex",
          // Adjust the padding for floating and inset variants.
          variant === "floating" || variant === "inset"
            ? `${appChromePaddingClassName} group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(8))+2px)]`
            : "group-data-[collapsible=icon]:w-(--sidebar-width-icon) group-data-[side=left]:border-r group-data-[side=right]:border-l",
          className
        )}
        {...props}
      >
        <FloatingChromeSurface
          data-sidebar="sidebar"
          data-slot="sidebar-inner"
          floating={variant === "floating"}
          className={cn(
            "relative flex size-full min-h-0 min-w-0 flex-col overflow-x-hidden",
            variant !== "floating" && "bg-sidebar"
          )}
        >
          {children}
        </FloatingChromeSurface>
      </div>
    </div>
  )
}

function SidebarTrigger({
  className,
  onClick,
  ...props
}: React.ComponentProps<typeof Button>) {
  const { toggleSidebar } = useSidebar()

  return (
    <Button
      data-sidebar="trigger"
      data-slot="sidebar-trigger"
      variant="ghost"
      size="icon-sm"
      className={cn(className)}
      onClick={(event) => {
        onClick?.(event)
        toggleSidebar()
      }}
      {...props}
    >
      <PanelLeftIcon />
      <span className="sr-only">Toggle Sidebar</span>
    </Button>
  )
}

function SidebarResizeHandle({
  className,
  side = "left",
  ...props
}: React.ComponentProps<"div"> & {
  side?: "left" | "right"
}) {
  const {
    isMobile,
    open,
    sidebarWidthPx,
    setSidebarWidthPx,
    setSidebarResizing,
  } = useSidebar()
  const mounted = useSidebarMounted()

  const clampWidth = React.useCallback((value: number) => {
    return Math.min(
      SIDEBAR_WIDTH_MAX_PX,
      Math.max(SIDEBAR_WIDTH_MIN_PX, value)
    )
  }, [])

  const onPointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (isMobile || !open) return
      event.preventDefault()
      const startX = event.clientX
      const startW = sidebarWidthPx
      const target = event.currentTarget
      target.setPointerCapture(event.pointerId)
      setSidebarResizing(true)

      const onMove = (ev: PointerEvent) => {
        const delta =
          side === "left" ? ev.clientX - startX : startX - ev.clientX
        setSidebarWidthPx(clampWidth(startW + delta))
      }

      const onEnd = (ev: PointerEvent) => {
        if (target.hasPointerCapture(ev.pointerId)) {
          target.releasePointerCapture(ev.pointerId)
        }
        target.removeEventListener("pointermove", onMove)
        target.removeEventListener("pointerup", onEnd)
        target.removeEventListener("pointercancel", onEnd)
        setSidebarResizing(false)
      }

      target.addEventListener("pointermove", onMove)
      target.addEventListener("pointerup", onEnd)
      target.addEventListener("pointercancel", onEnd)
    },
    [
      isMobile,
      open,
      setSidebarResizing,
      setSidebarWidthPx,
      sidebarWidthPx,
      side,
      clampWidth,
    ]
  )

  const onKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (isMobile || !open) return
      const step = event.shiftKey ? 24 : 8
      if (side === "left") {
        if (event.key === "ArrowRight") {
          event.preventDefault()
          setSidebarWidthPx((w) => clampWidth(w + step))
        } else if (event.key === "ArrowLeft") {
          event.preventDefault()
          setSidebarWidthPx((w) => clampWidth(w - step))
        }
      } else {
        if (event.key === "ArrowLeft") {
          event.preventDefault()
          setSidebarWidthPx((w) => clampWidth(w + step))
        } else if (event.key === "ArrowRight") {
          event.preventDefault()
          setSidebarWidthPx((w) => clampWidth(w - step))
        }
      }
    },
    [clampWidth, isMobile, open, setSidebarWidthPx, side]
  )

  if ((mounted && isMobile) || !open) {
    return null
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-valuemin={SIDEBAR_WIDTH_MIN_PX}
      aria-valuemax={SIDEBAR_WIDTH_MAX_PX}
      aria-valuenow={Math.round(sidebarWidthPx)}
      aria-label="Resize Sidebar Width"
      data-slot="sidebar-resize-handle"
      tabIndex={0}
      className={cn(
        "touch-none select-none",
        "absolute inset-y-0 z-30 w-px bg-transparent",
        side === "left"
          ? "right-0 cursor-col-resize before:absolute before:inset-y-0 before:right-0 before:z-10 before:w-3 before:translate-x-1/2 before:bg-transparent"
          : "left-0 cursor-col-resize before:absolute before:inset-y-0 before:left-0 before:z-10 before:w-3 before:-translate-x-1/2 before:bg-transparent",
        "after:pointer-events-none after:absolute after:inset-y-0 after:w-px after:bg-transparent hover:after:bg-sidebar-border",
        side === "left" ? "after:right-0" : "after:left-0",
        "focus-visible:after:bg-sidebar-ring focus-visible:outline-none",
        className
      )}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      {...props}
    />
  )
}

function SidebarRail({ className, ...props }: React.ComponentProps<"button">) {
  const { toggleSidebar } = useSidebar()

  return (
    <button
      data-sidebar="rail"
      data-slot="sidebar-rail"
      aria-label="Toggle Sidebar"
      tabIndex={-1}
      onClick={toggleSidebar}
      title="Toggle Sidebar"
      className={cn(
        "absolute inset-y-0 z-20 hidden w-4 transition-all ease-linear group-data-[side=left]:-right-4 group-data-[side=right]:left-0 after:absolute after:inset-y-0 after:start-1/2 after:w-[2px] hover:after:bg-sidebar-border sm:flex ltr:-translate-x-1/2 rtl:-translate-x-1/2",
        "in-data-[side=left]:cursor-w-resize in-data-[side=right]:cursor-e-resize",
        "[[data-side=left][data-state=collapsed]_&]:cursor-e-resize [[data-side=right][data-state=collapsed]_&]:cursor-w-resize",
        "group-data-[collapsible=offcanvas]:translate-x-0 group-data-[collapsible=offcanvas]:after:left-full hover:group-data-[collapsible=offcanvas]:bg-sidebar",
        "[[data-side=left][data-collapsible=offcanvas]_&]:-right-2",
        "[[data-side=right][data-collapsible=offcanvas]_&]:-left-2",
        className
      )}
      {...props}
    />
  )
}

function SidebarInset({ className, children, ...props }: React.ComponentProps<"main">) {
  const multiColumn = useMultiColumnLayoutOptional()
  const active = !!multiColumn?.isMultiColumnActive
  const dragSession = multiColumn?.dragSession ?? null
  const soloHoverZone =
    !active && dragSession?.hoverTarget?.columnId === "solo"
      ? dragSession.hoverTarget.zone
      : null

  return (
    <main
      data-slot="sidebar-inset"
      data-multicolumn-drop-id={!active && dragSession ? "solo" : undefined}
      className={cn(
        "relative flex min-h-0 min-w-0 w-full flex-1 flex-col bg-transparent md:peer-data-[variant=inset]:m-2 md:peer-data-[variant=inset]:ml-0 md:peer-data-[variant=inset]:rounded-xl md:peer-data-[variant=inset]:shadow-sm md:peer-data-[variant=inset]:peer-data-[state=collapsed]:ml-2",
        className,
        active && "!mr-0"
      )}
      {...props}
    >
      {active ? <MultiColumnWorkspace /> : children}
      {!active && dragSession ? (
        <MultiColumnDropOverlay activeZone={soloHoverZone} />
      ) : null}
      {dragSession ? <MultiColumnDragChip session={dragSession} /> : null}
    </main>
  )
}

function SidebarInput({
  className,
  ...props
}: React.ComponentProps<typeof Input>) {
  return (
    <Input
      data-slot="sidebar-input"
      data-sidebar="input"
      className={cn("h-8 w-full bg-background shadow-none", className)}
      {...props}
    />
  )
}

function SidebarHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-header"
      data-sidebar="header"
      className={cn("flex min-w-0 flex-col gap-2 p-2", className)}
      {...props}
    />
  )
}

function SidebarFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-footer"
      data-sidebar="footer"
      className={cn("flex min-w-0 flex-col gap-2 p-2", className)}
      {...props}
    />
  )
}

function SidebarSeparator({
  className,
  ...props
}: React.ComponentProps<typeof Separator>) {
  return (
    <Separator
      data-slot="sidebar-separator"
      data-sidebar="separator"
      className={cn("mx-2 w-auto bg-sidebar-border", className)}
      {...props}
    />
  )
}

function SidebarContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-content"
      data-sidebar="content"
      className={cn(
        "no-scrollbar flex min-h-0 min-w-0 flex-1 flex-col gap-0 overflow-y-auto overflow-x-hidden group-data-[collapsible=icon]:overflow-hidden",
        className
      )}
      {...props}
    />
  )
}

function SidebarGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-group"
      data-sidebar="group"
      className={cn("relative flex w-full min-w-0 flex-col p-2", className)}
      {...props}
    />
  )
}

function SidebarGroupLabel({
  className,
  render,
  ...props
}: useRender.ComponentProps<"div"> & React.ComponentProps<"div">) {
  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(
      {
        className: cn(
          "flex h-6 shrink-0 items-center rounded-md px-2 text-xs font-medium text-sidebar-foreground/70 ring-sidebar-ring outline-hidden transition-[margin,opacity] duration-200 ease-linear group-data-[collapsible=icon]:-mt-6 group-data-[collapsible=icon]:opacity-0 focus-visible:ring-2 [&>svg]:size-4 [&>svg]:shrink-0",
          className
        ),
      },
      props
    ),
    render,
    state: {
      slot: "sidebar-group-label",
      sidebar: "group-label",
    },
  })
}

function SidebarGroupAction({
  className,
  render,
  ...props
}: useRender.ComponentProps<"button"> & React.ComponentProps<"button">) {
  return useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(
      {
        className: cn(
          "absolute top-3.5 right-3 flex aspect-square w-5 items-center justify-center rounded-md p-0 text-sidebar-foreground ring-sidebar-ring outline-hidden transition-transform group-data-[collapsible=icon]:hidden after:absolute after:-inset-2 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 md:after:hidden [&>svg]:size-4 [&>svg]:shrink-0",
          className
        ),
      },
      props
    ),
    render,
    state: {
      slot: "sidebar-group-action",
      sidebar: "group-action",
    },
  })
}

function SidebarGroupContent({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-group-content"
      data-sidebar="group-content"
      className={cn("w-full min-w-0 text-sm", className)}
      {...props}
    />
  )
}

function SidebarMenu({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-slot="sidebar-menu"
      data-sidebar="menu"
      className={cn("flex w-full min-w-0 flex-col gap-0", className)}
      {...props}
    />
  )
}

function SidebarMenuItem({ className, ...props }: React.ComponentProps<"li">) {
  return (
    <li
      data-slot="sidebar-menu-item"
      data-sidebar="menu-item"
      className={cn("group/menu-item relative min-w-0", className)}
      {...props}
    />
  )
}

const sidebarMenuButtonVariants = cva(
  "peer/menu-button group/menu-button flex w-full items-center gap-2 overflow-hidden rounded-lg p-2 text-left text-sm font-medium ring-sidebar-ring outline-hidden transition-[width,height,padding,background-color,box-shadow,color] group-has-data-[sidebar=menu-action]/menu-item:pr-8 group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:rounded-xl group-data-[collapsible=icon]:bg-transparent group-data-[collapsible=icon]:p-2! hover:bg-sidebar-accent/65 hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:bg-sidebar-accent/65 active:bg-sidebar-accent/78 disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 data-open:bg-sidebar-accent/70 border border-transparent data-active:border-(--purple-border) data-active:bg-[var(--purple-surface)] data-active:text-[var(--purple-foreground)] data-active:[box-shadow:var(--purple-sidebar-selected)] data-active:hover:bg-[var(--purple-surface)] data-active:hover:text-[var(--purple-foreground)] data-active:hover:[box-shadow:var(--purple-sidebar-selected)] dark:hover:bg-sidebar-accent/48 dark:data-active:hover:bg-[var(--purple-surface)] [&_svg]:size-4 [&_svg]:shrink-0 [&>span:last-child]:truncate",
  {
    variants: {
      variant: {
        default: "",
        outline:
          "bg-background/50 hover:bg-muted dark:bg-sidebar-accent/20 dark:hover:bg-sidebar-accent/38",
      },
      size: {
        default: "h-[30px] min-h-[30px] text-sm",
        sm: "h-[30px] min-h-[30px] text-xs",
        lg: "h-12 min-h-12 text-sm group-data-[collapsible=icon]:p-0!",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function SidebarMenuButton({
  render,
  isActive = false,
  variant = "default",
  size = "default",
  tooltip,
  className,
  ...props
}: useRender.ComponentProps<"button"> &
  React.ComponentProps<"button"> & {
    isActive?: boolean
    tooltip?: string | React.ComponentProps<typeof TooltipContent>
  } & VariantProps<typeof sidebarMenuButtonVariants>) {
  const { isMobile, state } = useSidebar()
  const comp = useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(
      {
        className: cn(sidebarMenuButtonVariants({ variant, size }), className),
      },
      props
    ),
    render: !tooltip ? render : <TooltipTrigger render={render} />,
    state: {
      slot: "sidebar-menu-button",
      sidebar: "menu-button",
      size,
      active: isActive,
    },
  })

  if (!tooltip) {
    return comp
  }

  if (typeof tooltip === "string") {
    tooltip = {
      children: tooltip,
    }
  }

  return (
    <Tooltip>
      {comp}
      <TooltipContent
        side="right"
        align="center"
        hidden={state !== "collapsed" || isMobile}
        {...tooltip}
      />
    </Tooltip>
  )
}

function SidebarMenuAction({
  className,
  render,
  showOnHover = false,
  ...props
}: useRender.ComponentProps<"button"> &
  React.ComponentProps<"button"> & {
    showOnHover?: boolean
  }) {
  return useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(
      {
        className: cn(
          "absolute top-1.5 right-1 flex aspect-square w-5 items-center justify-center rounded-md p-0 text-sidebar-foreground ring-sidebar-ring outline-hidden transition-transform group-data-[collapsible=icon]:hidden peer-hover/menu-button:text-sidebar-accent-foreground peer-data-[size=default]/menu-button:top-1.5 peer-data-[size=lg]/menu-button:top-2.5 peer-data-[size=sm]/menu-button:top-1.5 after:absolute after:-inset-2 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 md:after:hidden [&>svg]:size-4 [&>svg]:shrink-0",
          showOnHover &&
            "group-focus-within/menu-item:opacity-100 group-hover/menu-item:opacity-100 peer-data-active/menu-button:text-sidebar-accent-foreground aria-expanded:opacity-100 md:opacity-0",
          className
        ),
      },
      props
    ),
    render,
    state: {
      slot: "sidebar-menu-action",
      sidebar: "menu-action",
    },
  })
}

function SidebarMenuSkeleton({
  className,
  showIcon = false,
  ...props
}: React.ComponentProps<"div"> & {
  showIcon?: boolean
}) {
  // Random width between 50 to 90%.
  const [width] = React.useState(() => {
    return `${Math.floor(Math.random() * 40) + 50}%`
  })

  return (
    <div
      data-slot="sidebar-menu-skeleton"
      data-sidebar="menu-skeleton"
      className={cn("flex h-8 items-center gap-2 rounded-md px-2", className)}
      {...props}
    >
      {showIcon && (
        <Skeleton
          className="size-4 rounded-md"
          data-sidebar="menu-skeleton-icon"
        />
      )}
      <Skeleton
        className="h-4 max-w-(--skeleton-width) flex-1"
        data-sidebar="menu-skeleton-text"
        style={
          {
            "--skeleton-width": width,
          } as React.CSSProperties
        }
      />
    </div>
  )
}

function SidebarMenuSub({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-slot="sidebar-menu-sub"
      data-sidebar="menu-sub"
      className={cn(
        "flex min-w-0 flex-col gap-0.5 pb-0.5 pt-0 group-data-[collapsible=icon]:hidden",
        className
      )}
      {...props}
    />
  )
}

function SidebarMenuSubItem({
  className,
  ...props
}: React.ComponentProps<"li">) {
  return (
    <li
      data-slot="sidebar-menu-sub-item"
      data-sidebar="menu-sub-item"
      className={cn("group/menu-sub-item relative min-w-0 w-full", className)}
      {...props}
    />
  )
}

function SidebarMenuSubButton({
  render,
  size = "md",
  isActive = false,
  className,
  ...props
}: useRender.ComponentProps<"a"> &
  React.ComponentProps<"a"> & {
    size?: "sm" | "md"
    isActive?: boolean
  }) {
  return useRender({
    defaultTagName: "a",
    props: mergeProps<"a">(
      {
        className: cn(
          "flex h-[30px] min-h-[30px] w-full items-center justify-start gap-2 overflow-hidden rounded-lg px-2 py-0 text-left text-sm font-medium text-sidebar-foreground ring-sidebar-ring outline-hidden group-data-[collapsible=icon]:hidden hover:bg-sidebar-accent/65 hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:bg-sidebar-accent/65 active:bg-sidebar-accent/78 disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 data-[size=md]:text-sm data-[size=sm]:text-xs border border-transparent data-active:border-(--purple-border) data-active:bg-[var(--purple-surface)] data-active:text-[var(--purple-foreground)] data-active:[box-shadow:var(--purple-sidebar-selected)] data-active:hover:bg-[var(--purple-surface)] data-active:hover:text-[var(--purple-foreground)] data-active:hover:[box-shadow:var(--purple-sidebar-selected)] dark:hover:bg-sidebar-accent/48 dark:data-active:hover:bg-[var(--purple-surface)] [&>span:last-child]:truncate [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-sidebar-accent-foreground",
          className
        ),
      },
      props
    ),
    render,
    state: {
      slot: "sidebar-menu-sub-button",
      sidebar: "menu-sub-button",
      size,
      active: isActive,
    },
  })
}

export {
  SIDEBAR_GLASS_ICON,
  SIDEBAR_GLASS_ROW_ACTION,
  SIDEBAR_GLASS_SEGMENTED,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInput,
  SidebarInset,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarRail,
  SidebarResizeHandle,
  SidebarSeparator,
  SidebarTrigger,
  useSidebar,
}
