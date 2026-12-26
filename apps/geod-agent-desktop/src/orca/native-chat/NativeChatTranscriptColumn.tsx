import type { ReactNode, Ref } from 'react'
import { cn } from '@/orca/lib/class-names'
const NATIVE_CHAT_TRANSCRIPT_COLUMN_CLASS = 'mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-4 px-[5px]'

/** Every transcript draws its rows here: composer-wide, and the region Find in chat searches. */
export function NativeChatTranscriptColumn({
  ref,
  className,
  botFindUnfolded,
  children
}: {
  ref?: Ref<HTMLDivElement>
  className?: string
  botFindUnfolded?: boolean
  children: ReactNode
}): React.JSX.Element {
  return (
    <div
      ref={ref}
      data-slot="message-group"
      data-native-chat-transcript-column
      data-native-chat-bot-find-unfolded={botFindUnfolded}
      // Shares the composer's maximum width; rail clearance and the 5px inner inset narrow constrained panes.
      className={cn(NATIVE_CHAT_TRANSCRIPT_COLUMN_CLASS, className)}
    >
      {children}
    </div>
  )
}
