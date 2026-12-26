"use client";

import { useReducedMotion } from "motion/react";
import { ListTree } from "lucide-react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { t } from "@/i18n";
import {
  type ComponentPropsWithRef,
  type Ref,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  PreviewRail,
  type PreviewRailItem,
} from "@/components/motion/preview-rail";
import { cn } from "@/lib/utils";
import { ScrollAreaRoot, ScrollAreaViewport, ScrollAreaScrollbar } from "@/components/ui/scroll-area";

const PREVIEW_TITLE_LENGTH = 56;
const PREVIEW_DESCRIPTION_LENGTH = 88;

function truncateMessageText(text: string, limit: number) {
  if (text.length <= limit) return text;
  const excerpt = text.slice(0, limit);
  const boundary = excerpt.lastIndexOf(" ");
  return `${excerpt.slice(0, boundary > limit * 0.65 ? boundary : limit).trim()}…`;
}

function getMessageText(message: HTMLElement) {
  const surface =
    message.querySelector<HTMLElement>('[data-slot="message-bubble-content"]') ??
    message.querySelector<HTMLElement>('[data-slot="message-content"]') ??
    message;
  return (surface.textContent ?? "").replace(/\s+/g, " ").trim();
}

function getMessagePreview(
  message: HTMLElement,
  assistantResponse?: HTMLElement,
) {
  const text = getMessageText(message);
  if (!text) {
    return { label: "Message", description: undefined };
  }

  if (text.length <= PREVIEW_TITLE_LENGTH) {
    const responseText = assistantResponse
      ? getMessageText(assistantResponse)
      : "";
    return {
      label: text,
      description: responseText
        ? truncateMessageText(responseText, PREVIEW_DESCRIPTION_LENGTH)
        : undefined,
    };
  }

  const titleExcerpt = text.slice(0, PREVIEW_TITLE_LENGTH);
  const titleBoundary = titleExcerpt.lastIndexOf(" ");
  const titleEnd =
    titleBoundary > PREVIEW_TITLE_LENGTH * 0.65
      ? titleBoundary
      : PREVIEW_TITLE_LENGTH;
  const label = `${text.slice(0, titleEnd).trim()}…`;
  const responseText = assistantResponse
    ? getMessageText(assistantResponse)
    : text.slice(titleEnd).trim();
  return {
    label,
    description: responseText
      ? truncateMessageText(responseText, PREVIEW_DESCRIPTION_LENGTH)
      : undefined,
  };
}

export interface MessageScrollerProps extends ComponentPropsWithRef<"div"> {
  /** Keep streamed output pinned while the reader remains near the end. */
  followOutput?: boolean;
  /** Resume following a new user message or submitted answer. */
  followKey?: string;
  /** Distance from the end that still counts as following the output. */
  followThreshold?: number;
  /** Smoothly follow growing content. */
  smooth?: boolean;
  /** Reports when the reader leaves or returns to the live edge. */
  onFollowChange?: (following: boolean) => void;
  /** Accessible label for the scrollable transcript. */
  label?: string;
  /** Marks the transcript as waiting for more streamed content. */
  busy?: boolean;
  /** Adds a compact rail for navigating between rendered Message rows. */
  navigation?: "rail";
  /** Accessible label for the optional message navigation rail. */
  navigationLabel?: string;
  viewportClassName?: string;
  contentClassName?: string;
  railClassName?: string;
  viewportRef?: Ref<HTMLElement>;
  viewportProps?: Omit<
    ComponentPropsWithRef<"section">,
    "children" | "className" | "ref"
  >;
  contentProps?: Omit<
    ComponentPropsWithRef<"div">,
    "children" | "className" | "ref"
  >;
}

export function MessageScroller({
  followOutput = true,
  followKey,
  followThreshold = 56,
  smooth = true,
  onFollowChange,
  label = "Conversation",
  busy,
  navigation,
  navigationLabel = "Message navigation",
  viewportClassName,
  contentClassName,
  railClassName,
  viewportRef: externalViewportRef,
  viewportProps,
  contentProps,
  className,
  children,
  ...props
}: MessageScrollerProps) {
  const reduce = useReducedMotion() ?? false;
  const viewportRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const followingRef = useRef(followOutput);
  const readerScrolledRef = useRef(false);
  const previousBusyRef = useRef(busy);
  const userScrollUntilRef = useRef(0);
  const programmaticScrollRef = useRef(false);
  const scrollTimerRef = useRef<number | undefined>(undefined);
  const frameRef = useRef<number | undefined>(undefined);
  const followFrameRef = useRef<number | undefined>(undefined);
  const railFrameRef = useRef<number | undefined>(undefined);
  const railIdRef = useRef(new WeakMap<HTMLElement, string>());
  const railIdCounterRef = useRef(0);
  const railTargetsRef = useRef(new Map<string, HTMLElement>());
  const [railItems, setRailItems] = useState<PreviewRailItem[]>([]);
  const [activeRailId, setActiveRailId] = useState("");
  const [railOverflowing, setRailOverflowing] = useState(false);
  const [menuMode, setMenuMode] = useState(false);
  const idleTimerRef = useRef<number | undefined>(undefined);
  const {
    onScroll: onViewportScroll,
    onWheel: onViewportWheel,
    onTouchStart: onViewportTouchStart,
    onPointerDown: onViewportPointerDown,
    onClickCapture: onViewportClickCapture,
    onKeyDown: onViewportKeyDown,
    ...restViewportProps
  } = viewportProps ?? {};

  const setViewportRef = useCallback(
    (node: HTMLElement | null) => {
      viewportRef.current = node;
      if (typeof externalViewportRef === "function") {
        externalViewportRef(node);
      } else if (externalViewportRef) {
        externalViewportRef.current = node;
      }
    },
    [externalViewportRef],
  );

  const setFollowing = useCallback(
    (next: boolean) => {
      if (followingRef.current === next) return;
      followingRef.current = next;
      if (viewportRef.current) viewportRef.current.style.overflowAnchor = next ? "none" : "auto";
      onFollowChange?.(next);
    },
    [onFollowChange],
  );

  const updateActiveRailItem = useCallback(() => {
    if (navigation !== "rail") return;
    const viewport = viewportRef.current;
    const targets = [...railTargetsRef.current.entries()];
    if (!viewport || targets.length === 0) return;

    const viewportRect = viewport.getBoundingClientRect();
    if (viewport.scrollTop <= followThreshold) {
      const firstId = targets[0]?.[0] ?? "";
      setActiveRailId((current) => (current === firstId ? current : firstId));
      return;
    }

    const distanceFromEnd =
      viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
    if (distanceFromEnd <= followThreshold) {
      const lastId = targets.at(-1)?.[0] ?? "";
      setActiveRailId((current) => (current === lastId ? current : lastId));
      return;
    }

    const viewportCenter = viewportRect.top + viewportRect.height / 2;
    let nearestId = targets[0]?.[0] ?? "";
    let nearestDistance = Number.POSITIVE_INFINITY;

    for (const [id, element] of targets) {
      const rect = element.getBoundingClientRect();
      const messageCenter = rect.top + rect.height / 2;
      const distance = Math.abs(messageCenter - viewportCenter);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestId = id;
      }
    }

    setActiveRailId((current) =>
      current === nearestId ? current : nearestId,
    );
  }, [followThreshold, navigation]);

  const syncRailItems = useCallback(() => {
    if (navigation !== "rail") return;
    const content = contentRef.current;
    const viewport = viewportRef.current;
    if (!content || !viewport) return;

    if (!viewport.clientHeight || !viewport.clientWidth) return;
    const messages = Array.from(
      content.querySelectorAll<HTMLElement>('[data-slot="message"], [data-history-stop]'),
    ).filter(row=>!row.closest('.agent-work-records-body'));
    const long = viewport.scrollHeight > viewport.clientHeight * 1.18 && messages.length >= 4;
    setRailOverflowing(long);
    if(!long) {
      railTargetsRef.current.clear();
      setRailItems(current=>current.length ? [] : current);
      return;
    }
    // A dense index is scrollable instead of packing targets into smaller ticks.
    setMenuMode(viewport.clientWidth < 818 || messages.length * 14 > viewport.clientHeight - 40);
    const targets = new Map<string, HTMLElement>();
    const nextItems = messages.map((message, index) => {
      let id = railIdRef.current.get(message);
      if (!id) {
        railIdCounterRef.current += 1;
        id = `message-rail-${railIdCounterRef.current}`;
        railIdRef.current.set(message, id);
      }
      targets.set(id, message);
      const stop=message.dataset.historyStop;
      const preview = stop
        ? { label: truncateMessageText(stop,PREVIEW_TITLE_LENGTH), description: undefined }
        : getMessagePreview(message);

      return {
        id,
        label: preview.label,
        description: preview.description,
        ariaLabel: t("定位到第 {0} 项 · {1}",{"0":index+1,"1":preview.label}),
      };
    });

    railTargetsRef.current = targets;
    setRailItems((current) => {
      const unchanged =
        current.length === nextItems.length &&
        current.every(
          (item, index) =>
            item.id === nextItems[index]?.id &&
            item.label === nextItems[index]?.label &&
            item.description === nextItems[index]?.description &&
            item.ariaLabel === nextItems[index]?.ariaLabel,
        );
      return unchanged ? current : nextItems;
    });
  }, [navigation]);

  const scheduleRailSync = useCallback(() => {
    if (navigation !== "rail") return;
    if (railFrameRef.current) cancelAnimationFrame(railFrameRef.current);
    railFrameRef.current = requestAnimationFrame(() => {
      syncRailItems();
      updateActiveRailItem();
    });
  }, [navigation, syncRailItems, updateActiveRailItem]);

  const scrollToEnd = useCallback((behavior: ScrollBehavior) => {
    const viewport = viewportRef.current;
    if (!viewport || !viewport.clientHeight) return;

    // Content resize and turn completion may arrive in the same frame.
    // Keep just one scroll driver active for this pane.
    if (followFrameRef.current !== undefined) cancelAnimationFrame(followFrameRef.current);
    followFrameRef.current = undefined;
    programmaticScrollRef.current = true;
    if (typeof viewport.scrollTo === "function") {
      viewport.scrollTo({ top: viewport.scrollHeight, behavior });
    } else {
      viewport.scrollTop = viewport.scrollHeight;
    }
    if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = window.setTimeout(() => {
      programmaticScrollRef.current = false;
    }, behavior === "smooth" ? 320 : 0);
  }, []);

  const animateFollow = useCallback(() => {
    if (followFrameRef.current !== undefined) return;
    const tick = () => {
      const viewport = viewportRef.current;
      if (!viewport || !viewport.clientHeight || !followingRef.current) { followFrameRef.current = undefined; programmaticScrollRef.current = false; return; }
      const target = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
      const distance = target - viewport.scrollTop;
      programmaticScrollRef.current = true;
      // WebView2 rounds scrollTop to physical pixels. A subpixel step can
      // otherwise keep requesting frames after the transcript has settled.
      if (Math.abs(distance) <= 2) {
        viewport.scrollTop = target;
        followFrameRef.current = undefined;
        if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = window.setTimeout(() => { programmaticScrollRef.current = false; }, 80);
        return;
      }
      viewport.scrollTop += distance * 0.26;
      followFrameRef.current = requestAnimationFrame(tick);
    };
    followFrameRef.current = requestAnimationFrame(tick);
  }, []);

  const handleScroll = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport || programmaticScrollRef.current) return;

    const distance =
      viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
    // Content growth can emit scroll events without any reader input.
    if (distance <= followThreshold) {
      readerScrolledRef.current = false;
      setFollowing(true);
    } else if (performance.now() < userScrollUntilRef.current) {
      readerScrolledRef.current = true;
      setFollowing(false);
    }
    if (navigation==="rail") {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = window.setTimeout(updateActiveRailItem,105);
    }
  }, [followThreshold, setFollowing, updateActiveRailItem,navigation]);

  const leaveLiveEdge = useCallback((readerInput = true) => {
    if (readerInput) userScrollUntilRef.current = performance.now() + 1200;
    if (followFrameRef.current !== undefined) cancelAnimationFrame(followFrameRef.current);
    followFrameRef.current = undefined;
    programmaticScrollRef.current = false;
  }, []);

  useLayoutEffect(() => {
    followingRef.current = followOutput;
    if (!followOutput) return;

    frameRef.current = requestAnimationFrame(() => scrollToEnd("auto"));
    return () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
    };
  }, [followOutput, scrollToEnd]);

  useLayoutEffect(() => {
    readerScrolledRef.current = false;
    userScrollUntilRef.current = 0;
    setFollowing(followOutput);
    if (followOutput) scrollToEnd("auto");
  }, [followKey, followOutput, setFollowing, scrollToEnd]);

  useLayoutEffect(() => {
    const completed = previousBusyRef.current && !busy;
    previousBusyRef.current = busy;
    if (completed && followOutput && !readerScrolledRef.current) {
      setFollowing(true);
      animateFollow();
    }
  }, [busy, followOutput, setFollowing, animateFollow]);

  useEffect(() => {
    const content = contentRef.current;
    if (!content || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(() => {
      scheduleRailSync();
      const viewport = viewportRef.current;
      if (followOutput && viewport && viewport.clientHeight > 0 && viewport.scrollHeight <= viewport.clientHeight + 1) {
        readerScrolledRef.current = false;
        setFollowing(true);
        return;
      }
      if (!followOutput || !followingRef.current) return;
      // Independent panes can grow in the same frame. Native smooth scrolls
      // can cancel one another in WebView2. Keep following in this viewport
      // until it settles, even if the final answer arrived in one chunk.
      if (smooth && !reduce) animateFollow();
      else scrollToEnd("auto");
    });
    observer.observe(content);
    if (viewportRef.current) observer.observe(viewportRef.current);

    return () => observer.disconnect();
  }, [animateFollow, followOutput, reduce, scheduleRailSync, scrollToEnd, setFollowing, smooth]);

  useEffect(() => {
    if (navigation !== "rail") {
      railTargetsRef.current.clear();
      setRailItems([]);
      setRailOverflowing(false);
      return;
    }

    const content = contentRef.current;
    const viewport = viewportRef.current;
    if (!content || !viewport) return;

    scheduleRailSync();
    const mutationObserver =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(records=>{
          if(records.some(record=>record.type==="attributes" || [...record.addedNodes,...record.removedNodes].some(node=>
            node instanceof HTMLElement && (node.matches('[data-slot="message"],[data-history-stop]') || node.querySelector('[data-slot="message"],[data-history-stop]'))
          ))) scheduleRailSync()
        });
    mutationObserver?.observe(content, {
      childList: true,
      attributes:true, attributeFilter:["data-history-stop"],
      subtree: true,
    });


    return () => {
      mutationObserver?.disconnect();
    };
  }, [navigation, scheduleRailSync]);

  useEffect(
    () => () => {
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
      if (followFrameRef.current !== undefined) cancelAnimationFrame(followFrameRef.current);
      followFrameRef.current = undefined;
      if (railFrameRef.current) cancelAnimationFrame(railFrameRef.current);
      window.clearTimeout(idleTimerRef.current);
    },
    [],
  );

  const scrollToRailItem = useCallback(
    (item: PreviewRailItem) => {
      const viewport = viewportRef.current;
      const target = railTargetsRef.current.get(item.id);
      if (!viewport || !target) return;

      // The last question can have a long answer. Jump-to-latest is separate.
      leaveLiveEdge();
      readerScrolledRef.current=true;
      setActiveRailId(item.id);
      setFollowing(false);
      programmaticScrollRef.current = true;
      const viewportRect = viewport.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const top =
        viewport.scrollTop +
        targetRect.top -
        viewportRect.top -
        Math.min(56, viewport.clientHeight * .12);
      const behavior = reduce || !smooth ? "auto" : "smooth";

      if (typeof viewport.scrollTo === "function") {
        viewport.scrollTo({ top, behavior });
      } else {
        viewport.scrollTop = top;
      }
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = window.setTimeout(() => {
        programmaticScrollRef.current = false;
      }, behavior === "smooth" ? 320 : 0);
    },
    [leaveLiveEdge, reduce, setFollowing, smooth],
  );

  const viewport = (
    <ScrollAreaRoot className="h-full min-h-0">
    <ScrollAreaViewport
      ref={setViewportRef}
      role="region"
      aria-label={label}
      {...restViewportProps}
      onScroll={(event) => {
        handleScroll();
        onViewportScroll?.(event);
      }}
      onWheel={(event) => {
        if (event.deltaY < 0 && event.currentTarget.scrollHeight > event.currentTarget.clientHeight + 1 &&
            !(event.target instanceof Element && event.target.closest(".agent-work-reasoning-area, .agent-work-code-area"))) {
          readerScrolledRef.current = true;
          setFollowing(false);
          leaveLiveEdge();
        }
        onViewportWheel?.(event);
      }}
      onTouchStart={(event) => {
        leaveLiveEdge();
        onViewportTouchStart?.(event);
      }}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) leaveLiveEdge();
        onViewportPointerDown?.(event);
      }}
      onClickCapture={(event) => {
        // Reading an expanded execution record should keep its trigger in view.
        if (event.target instanceof Element && event.target.closest("button[aria-expanded], summary")) {
          readerScrolledRef.current = true;
          leaveLiveEdge(false);
          setFollowing(false);
        }
        onViewportClickCapture?.(event);
      }}
      onKeyDown={(event) => {
        if (event.currentTarget.scrollHeight > event.currentTarget.clientHeight + 1 &&
            ["ArrowUp", "PageUp", "Home"].includes(event.key)) {
          readerScrolledRef.current = true;
          setFollowing(false);
          leaveLiveEdge();
        }
        onViewportKeyDown?.(event);
      }}
      className={cn(
        "h-full overflow-y-auto overscroll-contain outline-none [overflow-anchor:none] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        navigation === "rail"
          ? "[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          : "",
        viewportClassName,
        navigation === "rail" && railOverflowing && !menuMode && "has-navigation",
      )}
    >
      <div
        ref={contentRef}
        role="log"
        aria-live="polite"
        aria-relevant="additions text"
        aria-busy={busy}
        className={contentClassName}
        {...contentProps}
      >
        {children}
      </div>
    </ScrollAreaViewport>
    <ScrollAreaScrollbar/>
    </ScrollAreaRoot>
  );

  return (
    <div
      data-slot="message-scroller"
      className={cn("min-h-0 relative", className)}
      {...props}
    >
      {navigation === "rail" ? (
        <PreviewRail
          items={railOverflowing && !menuMode ? railItems : []}
          label={navigationLabel}
          activeId={activeRailId}
          onItemSelect={scrollToRailItem}
          previewSide="before"
          highlightActive
          itemSize={14}
          className="h-full min-h-0 overflow-hidden"
          previewContainerClassName="right-8 left-3"
          previewClassName="mr-1 w-64 max-w-full [&_[data-slot=preview-rail-card]]:h-20 [&_[data-slot=preview-rail-card]]:overflow-hidden [&_[data-slot=preview-rail-card]]:p-3 [&_[data-slot=preview-rail-title]]:line-clamp-1 [&_[data-slot=preview-rail-title]]:text-sm [&_[data-slot=preview-rail-title]]:leading-4 [&_[data-slot=preview-rail-description]]:line-clamp-2 [&_[data-slot=preview-rail-description]]:text-sm [&_[data-slot=preview-rail-description]]:leading-4"
          railClassName={cn(
            "absolute inset-y-3 right-1 w-7 content-center py-1 [&_[data-slot=preview-rail-item]]:w-7 [&_[data-slot=preview-rail-item]]:justify-end [&_[data-slot=preview-rail-tick]]:h-px [&_[data-slot=preview-rail-tick]]:w-4 [&_[data-slot=preview-rail-tick]]:origin-right",
            railOverflowing && !menuMode
              ? "pointer-events-auto opacity-100"
              : "pointer-events-none opacity-0",
            railClassName,
          )}
        >
          {viewport}
        </PreviewRail>
      ) : (
        viewport
      )}
      {navigation==="rail" && railOverflowing && menuMode && <Menu.Root modal={false}>
        <Menu.Trigger className="agent-index-trigger" type="button" aria-label={navigationLabel}><ListTree size={15}/></Menu.Trigger>
        <Menu.Portal><Menu.Content className="dock-menu agent-index-menu" sideOffset={5} collisionPadding={8} align="end">
          <Menu.Label>{navigationLabel}</Menu.Label>
          {railItems.map((item,index)=><Menu.Item key={item.id} data-current={activeRailId===item.id}
            aria-label={item.ariaLabel} onSelect={()=>scrollToRailItem(item)}>
            <span>{index+1}</span><b>{item.label}</b>
          </Menu.Item>)}
        </Menu.Content></Menu.Portal>
      </Menu.Root>}
    </div>
  );
}
