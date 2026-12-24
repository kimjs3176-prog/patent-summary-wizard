import { useState } from "react";
import { Play } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { PatentVideo } from "@/lib/patentVideo";

/** 이 특허의 기술소개영상이 있을 때만 요약서 위에 나오는 한 줄 카드. 누르면 그 자리에서 재생한다. 인쇄·PDF에는 없다. */
export function PatentVideoCard({ video, title }: { video: PatentVideo; title?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="patent-video-card"
        className="print:hidden group mx-auto mb-3 flex w-full max-w-[864px] items-center gap-4 rounded-2xl border border-border bg-card p-3 text-left shadow-sm transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <span className="relative block aspect-video w-32 shrink-0 overflow-hidden rounded-xl bg-foreground sm:w-40">
          {video.poster && (
            <img src={video.poster} alt="" loading="lazy" className="h-full w-full object-cover" />
          )}
          <span className="absolute inset-0 flex items-center justify-center bg-foreground/20">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-background text-primary shadow-md transition-transform group-hover:scale-110 motion-reduce:transition-none">
              <Play className="ml-0.5 h-4 w-4 fill-current" />
            </span>
          </span>
        </span>
        <span className="min-w-0">
          <span className="block text-[16px] font-bold text-foreground">기술소개영상 보기</span>
          <span className="mt-0.5 block text-[13px] leading-relaxed text-muted-foreground break-keep">
            이 특허의 핵심을 짧은 영상으로 소개합니다.
          </span>
        </span>
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-4xl gap-3 p-4 sm:p-5">
          <DialogTitle className="pr-8 text-[16px] leading-snug break-keep">{title || "기술소개영상"}</DialogTitle>
          <DialogDescription className="sr-only">특허 기술소개영상 재생</DialogDescription>
          {open && (
            <video
              src={video.url}
              poster={video.poster}
              controls
              autoPlay
              playsInline
              controlsList="nodownload noremoteplayback"
              disablePictureInPicture
              onContextMenu={(e) => e.preventDefault()}
              className="aspect-video w-full rounded-xl bg-black"
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
