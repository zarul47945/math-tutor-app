"use client";

import {
  type TrackReference,
  type TrackReferenceOrPlaceholder,
  VideoTrack,
} from "@livekit/components-react";
import type { Participant } from "livekit-client";
import type {
  ChangeEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { useBoardFullscreen } from "@/components/room/use-board-fullscreen";
import { GeometryInstrumentPanel, GeometryInstruments } from "@/components/room/geometry-instruments";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { drawGeometryStroke } from "@/lib/livekit/draw-geometry-stroke";
import { createGeometryInstrument, isGeometryTool, type GeometryInstrument } from "@/lib/geometry-tools";
import type {
  WhiteboardPoint,
  WhiteboardStroke,
  WhiteboardTool,
} from "@/lib/livekit/signals";
import type { LessonWorksheet, LiveKitRole } from "@/lib/types";
import { formatSeconds } from "@/lib/utils";
import { validateWorksheetFile } from "@/lib/worksheet-files";
import {
  clampWorksheetZoom,
  getAnchorScrollDelta,
  getBoardAnchor,
  getGestureZoom,
  getPinchGeometry,
  getPinchZoom,
  getWheelZoom,
  type PinchPoint,
} from "@/lib/worksheet-pinch-zoom";

type PdfJsModule = typeof import("pdfjs-dist");
type PdfDocumentProxy = Awaited<ReturnType<PdfJsModule["getDocument"]>["promise"]>;

type DocumentSize = {
  height: number;
  key: string;
  width: number;
};

type QuestionPosition = "center" | "left" | "right";

type PanInteraction = {
  pointerId: number;
  pointerX: number;
  pointerY: number;
  scrollLeft: number;
  scrollTop: number;
};

type PinchInteraction = {
  anchor: PinchPoint;
  distance: number;
  zoom: number;
};

type PendingPinchAnchor = { anchor: PinchPoint; center: PinchPoint };

type WebkitGestureEvent = Event & { scale: number; clientX?: number; clientY?: number };

const PDF_WORKER_SRC = new URL(
  "pdfjs-dist/build/pdf.worker.mjs",
  import.meta.url,
).toString();

const CONSULTATION_COLORS = [
  "#111827",
  "#dc2626",
  "#f97316",
  "#facc15",
  "#165dff",
  "#16a34a",
  "#7c3aed",
];

function isTrackReference(
  trackRef: TrackReferenceOrPlaceholder | null,
): trackRef is TrackReference {
  return trackRef !== null && trackRef.publication !== undefined;
}

function isPdfWorksheet(worksheet: LessonWorksheet | null) {
  return worksheet?.file_mime_type === "application/pdf";
}

function isImageWorksheet(worksheet: LessonWorksheet | null) {
  return worksheet?.file_mime_type?.startsWith("image/") ?? false;
}

function drawStroke(
  context: CanvasRenderingContext2D,
  height: number,
  lineScale: number,
  stroke: WhiteboardStroke,
  width: number,
) {
  if (stroke.points.length === 0) {
    return;
  }

  const firstPoint = stroke.points[0];
  const lastPoint = stroke.points[stroke.points.length - 1] ?? firstPoint;

  context.save();
  context.globalCompositeOperation =
    stroke.tool === "eraser" ? "destination-out" : "source-over";
  context.strokeStyle = stroke.color;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.lineWidth = Math.max(1, stroke.size * lineScale);

  if (drawGeometryStroke(context, height, stroke, width, lineScale)) {
    context.restore();
    return;
  }

  if (stroke.tool === "line") {
    context.beginPath();
    context.moveTo(firstPoint.x * width, firstPoint.y * height);
    context.lineTo(lastPoint.x * width, lastPoint.y * height);
    context.stroke();
    context.restore();
    return;
  }

  if (stroke.tool === "rectangle") {
    const x = Math.min(firstPoint.x, lastPoint.x) * width;
    const y = Math.min(firstPoint.y, lastPoint.y) * height;
    context.strokeRect(
      x,
      y,
      Math.abs(lastPoint.x - firstPoint.x) * width,
      Math.abs(lastPoint.y - firstPoint.y) * height,
    );
    context.restore();
    return;
  }

  if (stroke.tool === "ellipse") {
    context.beginPath();
    context.ellipse(
      ((firstPoint.x + lastPoint.x) / 2) * width,
      ((firstPoint.y + lastPoint.y) / 2) * height,
      (Math.abs(lastPoint.x - firstPoint.x) * width) / 2,
      (Math.abs(lastPoint.y - firstPoint.y) * height) / 2,
      0,
      0,
      Math.PI * 2,
    );
    context.stroke();
    context.restore();
    return;
  }

  context.beginPath();
  context.moveTo(firstPoint.x * width, firstPoint.y * height);
  stroke.points.slice(1).forEach((point) => {
    context.lineTo(point.x * width, point.y * height);
  });

  if (stroke.points.length === 1) {
    context.lineTo(firstPoint.x * width + 0.5, firstPoint.y * height + 0.5);
  }

  context.stroke();
  context.restore();
}

function participantName(participant?: Participant | null) {
  if (!participant) {
    return "";
  }

  return participant.name?.trim() || participant.identity;
}

function ConsultationVideoTile({
  label,
  participant,
  roleLabel,
  trackRef,
}: {
  label: string;
  participant?: Participant | null;
  roleLabel: string;
  trackRef?: TrackReferenceOrPlaceholder | null;
}) {
  const resolvedTrackRef = trackRef && isTrackReference(trackRef) ? trackRef : null;
  const displayName = participantName(participant) || label;

  return (
    <div className="relative aspect-video min-h-28 w-full overflow-hidden rounded-2xl border border-white/10 bg-[#0b1220] shadow-2xl">
      <div className="absolute left-2 top-2 z-10 rounded-lg bg-blue-600 px-2 py-1 text-[10px] font-bold text-white shadow-lg sm:text-xs">
        {roleLabel}
      </div>
      <div aria-hidden="true" className="absolute right-2 top-2 z-10 hidden rounded-lg bg-black/50 px-2 py-1 text-xs text-emerald-300 shadow-lg backdrop-blur sm:block">
        ||||
      </div>
      {resolvedTrackRef ? (
        <VideoTrack
          className="absolute inset-0 h-full w-full object-cover"
          trackRef={resolvedTrackRef}
        />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center bg-[radial-gradient(circle_at_top,#1d4ed8,#111827_55%)]">
          <div className="space-y-1.5 text-center">
            <div className="mx-auto flex size-8 items-center justify-center rounded-full bg-white/10 text-lg font-black text-white sm:size-10 sm:text-xl">
              {displayName.charAt(0).toUpperCase()}
            </div>
            <p className="hidden text-xs font-semibold text-white/80 sm:block">
              Camera is currently off
            </p>
          </div>
        </div>
      )}
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-gradient-to-t from-black/85 via-black/30 to-transparent px-2 py-2 sm:px-3">
        <p className="truncate text-xs font-bold text-white sm:text-sm">{displayName}</p>
        <div className="shrink-0 whitespace-nowrap rounded-full bg-black/45 px-2 py-0.5 text-[10px] font-bold uppercase text-white sm:text-xs">
          {participant?.isCameraEnabled ? "Cam on" : "Cam off"}
        </div>
      </div>
    </div>
  );
}

export function ConsultationRoom({
  geometryInstruments,
  onGeometryInstrumentChange,
  canRedo,
  canUndo,
  cameraEnabled,
  connectionState,
  displayedElapsedSeconds,
  isBusy,
  joinCode,
  localCameraTrackRef,
  localParticipant,
  microphoneEnabled,
  onClearWhiteboard,
  onLeave,
  onRedoWhiteboard,
  onStrokeComplete,
  onToggleCamera,
  onToggleMicrophone,
  onUndoWhiteboard,
  onUploadWorksheetFile,
  onWorksheetPageChange,
  participantCount,
  remoteCameraTrackByIdentity,
  remoteParticipants,
  role,
  roomMessage,
  sessionTitle,
  whiteboardStrokes,
  worksheet,
  worksheetFileUrl,
  worksheetPageNumber,
  worksheetUploadPending,
}: {
  geometryInstruments: GeometryInstrument[];
  onGeometryInstrumentChange: (instrument: GeometryInstrument) => void;
  canRedo: boolean;
  canUndo: boolean;
  cameraEnabled: boolean;
  connectionState: string;
  displayedElapsedSeconds: number;
  isBusy: boolean;
  joinCode: string;
  localCameraTrackRef: TrackReferenceOrPlaceholder | null;
  localParticipant: Participant;
  microphoneEnabled: boolean;
  onClearWhiteboard: () => void;
  onLeave: () => void;
  onRedoWhiteboard: () => void;
  onStrokeComplete: (stroke: WhiteboardStroke) => void;
  onToggleCamera: () => void;
  onToggleMicrophone: () => void;
  onUndoWhiteboard: () => void;
  onUploadWorksheetFile?: (file: File) => void;
  onWorksheetPageChange: (pageNumber: number) => void;
  participantCount: number;
  remoteCameraTrackByIdentity: Map<string, TrackReferenceOrPlaceholder>;
  remoteParticipants: Participant[];
  role: LiveKitRole;
  roomMessage?: string | null;
  sessionTitle: string;
  whiteboardStrokes: WhiteboardStroke[];
  worksheet: LessonWorksheet | null;
  worksheetFileUrl: string | null;
  worksheetPageNumber: number;
  worksheetUploadPending: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const worksheetSurfaceRef = useRef<HTMLDivElement | null>(null);
  const worksheetPdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const worksheetPdfRenderTaskRef = useRef<{
    cancel: () => void;
    promise: Promise<void>;
  } | null>(null);
  const worksheetPdfRenderVersionRef = useRef(0);
  const currentStrokeRef = useRef<WhiteboardStroke | null>(null);
  const strokePointerIdRef = useRef<number | null>(null);
  const panInteractionRef = useRef<PanInteraction | null>(null);
  const panPointersRef = useRef(new Map<number, PinchPoint>());
  const pinchInteractionRef = useRef<PinchInteraction | null>(null);
  const pendingPinchAnchorRef = useRef<PendingPinchAnchor | null>(null);
  const renderedZoomRef = useRef(1);
  const wheelZoomRef = useRef<number | null>(null);
  const webkitGestureRef = useRef<{ zoom: number; anchor: PinchPoint; center: PinchPoint } | null>(null);
  const trackpadZoomTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const [activePoints, setActivePoints] = useState<WhiteboardPoint[]>([]);
  const [imageNaturalSize, setImageNaturalSize] = useState<DocumentSize | null>(
    null,
  );
  const [isWorksheetPdfLoading, setIsWorksheetPdfLoading] = useState(false);
  const [questionPosition, setQuestionPosition] =
    useState<QuestionPosition>("center");
  const [questionZoom, setQuestionZoom] = useState(1);
  const [isPanMode, setIsPanMode] = useState(false);
  const [worksheetSurfaceSize, setWorksheetSurfaceSize] = useState({
    height: 0,
    width: 0,
  });
  const [loadedWorksheetPdf, setLoadedWorksheetPdf] = useState<{
    document: PdfDocumentProxy;
    sourceUrl: string;
  } | null>(null);
  const [worksheetPdfError, setWorksheetPdfError] = useState<string | null>(null);
  const [worksheetPdfCanvasReadyFileKey, setWorksheetPdfCanvasReadyFileKey] =
    useState<string | null>(null);
  const [worksheetPdfPageSize, setWorksheetPdfPageSize] =
    useState<DocumentSize | null>(null);
  const [selectedColor, setSelectedColor] = useState("#165dff");
  const [selectedSize, setSelectedSize] = useState(4);
  const [selectedTool, setSelectedTool] = useState<WhiteboardTool>("pen");
  const [isPanning, setIsPanning] = useState(false);
  const [isPinching, setIsPinching] = useState(false);
  const [isTrackpadZooming, setIsTrackpadZooming] = useState(false);
  const [showBottomToolbar, setShowBottomToolbar] = useState(true);
  const [showBoardOptions, setShowBoardOptions] = useState(false);
  const {
    buttonLabel: fullscreenButtonLabel,
    errorMessage: fullscreenErrorMessage,
    isActive: isBoardExpanded,
    isExpanded: isExpandedView,
    isPending: isFullscreenPending,
    toggleFullscreen: handleToggleBrowserFullscreen,
  } = useBoardFullscreen(boardRef);
  const remoteParticipant = remoteParticipants[0] ?? null;
  const tutorParticipant = role === "teacher" ? localParticipant : remoteParticipant;
  const studentParticipant = role === "student" ? localParticipant : remoteParticipant;
  const tutorTrackRef =
    role === "teacher"
      ? localCameraTrackRef
      : tutorParticipant
        ? remoteCameraTrackByIdentity.get(tutorParticipant.identity) ?? null
        : null;
  const studentTrackRef =
    role === "student"
      ? localCameraTrackRef
      : studentParticipant
        ? remoteCameraTrackByIdentity.get(studentParticipant.identity) ?? null
        : null;
  const currentStrokeColor = selectedTool === "eraser" ? "#ffffff" : selectedColor;
  const canClear = whiteboardStrokes.length > 0;
  const activeInstrument = geometryInstruments.find((item) => item.owner === role && item.kind === selectedTool && item.visible);
  const isWorksheetPdf = isPdfWorksheet(worksheet);
  const isWorksheetImage = isImageWorksheet(worksheet);
  const canUploadWorksheet = role === "teacher" && Boolean(onUploadWorksheetFile);
  const uploadLabel = worksheet?.file_path ? "Replace question" : "Upload question";
  const worksheetFileKey = worksheet?.file_path ?? "sample-question";
  const worksheetPageKey = `${worksheetFileKey}:${worksheetPageNumber}`;
  const pdfSourceUrl = isWorksheetPdf && worksheetFileUrl ? worksheetFileUrl : null;
  const worksheetPdfDocument =
    loadedWorksheetPdf?.sourceUrl === pdfSourceUrl
      ? loadedWorksheetPdf.document
      : null;
  const worksheetPageCount = worksheetPdfDocument?.numPages ?? 0;
  const worksheetDocumentSize =
    isWorksheetImage && imageNaturalSize?.key === worksheetFileKey
      ? imageNaturalSize
      : isWorksheetPdf && worksheetPdfPageSize?.key === worksheetPageKey
        ? worksheetPdfPageSize
        : null;
  const worksheetAvailableSize = useMemo(
    () => ({
      height: Math.max((worksheetSurfaceSize.height || 620) - 32, 240),
      width: Math.max((worksheetSurfaceSize.width || 900) - 32, 320),
    }),
    [worksheetSurfaceSize.height, worksheetSurfaceSize.width],
  );

  const worksheetQuestionSize = useMemo(() => {
    if (!worksheetDocumentSize?.width || !worksheetDocumentSize.height) {
      return {
        height: Math.round(worksheetAvailableSize.height * questionZoom),
        width: Math.round(worksheetAvailableSize.width * questionZoom),
      };
    }

    const fitScale = Math.min(
      worksheetAvailableSize.width / worksheetDocumentSize.width,
      worksheetAvailableSize.height / worksheetDocumentSize.height,
    );

    return {
      height: Math.max(
        1,
        Math.round(worksheetDocumentSize.height * fitScale * questionZoom),
      ),
      width: Math.max(
        1,
        Math.round(worksheetDocumentSize.width * fitScale * questionZoom),
      ),
    };
  }, [questionZoom, worksheetAvailableSize, worksheetDocumentSize]);

  const worksheetContentSize = useMemo(() => {
    // The writable paper is at least the visible board size, so blank side space is drawable.
    return {
      height: Math.max(
        Math.round(worksheetAvailableSize.height * questionZoom),
        worksheetQuestionSize.height,
      ),
      width: Math.max(
        Math.round(worksheetAvailableSize.width * questionZoom),
        worksheetQuestionSize.width,
      ),
    };
  }, [
    questionZoom,
    worksheetAvailableSize,
    worksheetQuestionSize.height,
    worksheetQuestionSize.width,
  ]);
  const worksheetSurfaceClassName =
    "relative min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain rounded-2xl border border-slate-200 bg-white shadow-inner";
  const worksheetContentFrameClassName =
    questionZoom > 1.01
      ? "flex min-h-full min-w-full items-start justify-start p-4"
      : "flex min-h-full min-w-full items-center justify-center p-4";
  const worksheetQuestionPositionClassName =
    questionPosition === "left"
      ? "justify-start"
      : questionPosition === "right"
        ? "justify-end"
        : "justify-center";

  const applyPinchAnchor = useCallback((pending: PendingPinchAnchor) => {
    const surface = worksheetSurfaceRef.current;
    const canvas = canvasRef.current;
    if (!surface || !canvas) return;

    const bounds = canvas.getBoundingClientRect();
    const delta = getAnchorScrollDelta(pending.anchor, pending.center, bounds);
    surface.scrollLeft += delta.x;
    surface.scrollTop += delta.y;
  }, []);

  useLayoutEffect(() => {
    renderedZoomRef.current = questionZoom;
    const pending = pendingPinchAnchorRef.current;
    if (pending) {
      applyPinchAnchor(pending);
      pendingPinchAnchorRef.current = null;
    }
  }, [applyPinchAnchor, questionZoom, worksheetContentSize.height, worksheetContentSize.width]);

  const tools = useMemo(
    () =>
      [
        ["pen", "Pen"],
        ["eraser", "Eraser"],
        ["line", "Line"],
        ["rectangle", "Box"],
        ["ellipse", "Circle"],
        ["ruler", "Pembaris / Ruler"],
        ["compass", "Jangka lukis / Compass"],
        ["protractor", "Jangka sudut / Protractor"],
        ["set-square", "Sesiku / Set square"],
      ] as Array<[WhiteboardTool, string]>,
    [],
  );

  const resizeBoardCanvas = useCallback(() => {
    const surface = worksheetSurfaceRef.current;

    if (!surface) {
      return;
    }

    setWorksheetSurfaceSize({
      height: surface.clientHeight,
      width: surface.clientWidth,
    });
  }, []);

  const queueBoardResize = useCallback(() => {
    window.requestAnimationFrame(() => {
      resizeBoardCanvas();
      window.setTimeout(resizeBoardCanvas, 120);
    });
  }, [resizeBoardCanvas]);

  useEffect(() => {
    const surface = worksheetSurfaceRef.current;

    if (!surface) {
      return;
    }

    resizeBoardCanvas();
    const observer = new ResizeObserver(resizeBoardCanvas);
    observer.observe(surface);

    return () => observer.disconnect();
  }, [resizeBoardCanvas]);

  useEffect(() => {
    queueBoardResize();
    window.addEventListener("resize", queueBoardResize);
    window.visualViewport?.addEventListener("resize", queueBoardResize);

    return () => {
      window.removeEventListener("resize", queueBoardResize);
      window.visualViewport?.removeEventListener("resize", queueBoardResize);
    };
  }, [isBoardExpanded, queueBoardResize]);

  useEffect(() => {
    worksheetPdfRenderTaskRef.current?.cancel();
    worksheetPdfRenderTaskRef.current = null;
    worksheetPdfRenderVersionRef.current += 1;

    if (!pdfSourceUrl) {
      return;
    }

    const sourceUrl = pdfSourceUrl;
    let isMounted = true;

    async function loadPdf() {
      setWorksheetPdfError(null);
      setIsWorksheetPdfLoading(true);

      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = PDF_WORKER_SRC;

        const loadingTask = pdfjs.getDocument({ url: sourceUrl });
        const loadedDocument = await loadingTask.promise;

        if (!isMounted) {
          return;
        }

        setLoadedWorksheetPdf({
          document: loadedDocument,
          sourceUrl,
        });
      } catch (error) {
        if (isMounted) {
          setWorksheetPdfError(
            error instanceof Error
              ? error.message
              : "Unable to render this PDF on the whiteboard.",
          );
        }
      } finally {
        if (isMounted) {
          setIsWorksheetPdfLoading(false);
        }
      }
    }

    void loadPdf();

    return () => {
      isMounted = false;
      worksheetPdfRenderTaskRef.current?.cancel();
    };
  }, [pdfSourceUrl]);

  useEffect(() => {
    if (
      worksheetPdfDocument &&
      worksheetPageNumber > worksheetPdfDocument.numPages
    ) {
      onWorksheetPageChange(1);
    }
  }, [onWorksheetPageChange, worksheetPageNumber, worksheetPdfDocument]);

  useEffect(() => {
    if (!worksheetPdfDocument || !isWorksheetPdf) {
      return;
    }

    const pdfDocument = worksheetPdfDocument;
    let isMounted = true;

    async function loadPageSize() {
      try {
        const safePageNumber = Math.max(
          1,
          Math.min(worksheetPageNumber, pdfDocument.numPages),
        );
        const page = await pdfDocument.getPage(safePageNumber);
        const viewport = page.getViewport({ scale: 1 });

        if (isMounted) {
          setWorksheetPdfPageSize({
            height: viewport.height,
            key: worksheetPageKey,
            width: viewport.width,
          });
        }
      } catch (error) {
        if (isMounted) {
          setWorksheetPdfError(
            error instanceof Error
              ? error.message
              : "Unable to measure this PDF page.",
          );
        }
      }
    }

    void loadPageSize();

    return () => {
      isMounted = false;
    };
  }, [
    isWorksheetPdf,
    worksheetPageKey,
    worksheetPageNumber,
    worksheetPdfDocument,
  ]);

  const renderWorksheetPdfPage = useCallback(async () => {
    const canvas = worksheetPdfCanvasRef.current;

    if (!canvas || !worksheetPdfDocument) {
      return;
    }

    const previousRenderTask = worksheetPdfRenderTaskRef.current;
    previousRenderTask?.cancel();
    const renderVersion = ++worksheetPdfRenderVersionRef.current;
    setWorksheetPdfError(null);
    setIsWorksheetPdfLoading(true);

    try {
      await previousRenderTask?.promise.catch(() => undefined);
      if (renderVersion !== worksheetPdfRenderVersionRef.current) {
        return;
      }

      const safePageNumber = Math.max(
        1,
        Math.min(worksheetPageNumber, worksheetPdfDocument.numPages),
      );
      const page = await worksheetPdfDocument.getPage(safePageNumber);
      if (renderVersion !== worksheetPdfRenderVersionRef.current) {
        return;
      }

      const unscaledViewport = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({
        scale: Math.max(0.1, worksheetQuestionSize.width / unscaledViewport.width),
      });
      const pixelRatio = window.devicePixelRatio || 1;
      const renderCanvas = document.createElement("canvas");
      const context = renderCanvas.getContext("2d");

      if (!context) {
        throw new Error("This browser cannot render the PDF worksheet.");
      }

      renderCanvas.width = Math.floor(viewport.width * pixelRatio);
      renderCanvas.height = Math.floor(viewport.height * pixelRatio);

      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      context.clearRect(0, 0, viewport.width, viewport.height);

      const renderTask = page.render({
        canvas: renderCanvas,
        canvasContext: context,
        viewport,
      });

      worksheetPdfRenderTaskRef.current = renderTask;
      await renderTask.promise;
      if (renderVersion !== worksheetPdfRenderVersionRef.current) {
        return;
      }

      canvas.width = renderCanvas.width;
      canvas.height = renderCanvas.height;
      canvas.style.width = `${worksheetQuestionSize.width}px`;
      canvas.style.height = `${worksheetQuestionSize.height}px`;

      const visibleContext = canvas.getContext("2d");
      if (!visibleContext) {
        throw new Error("This browser cannot display the PDF worksheet.");
      }

      visibleContext.drawImage(renderCanvas, 0, 0);
      setWorksheetPdfCanvasReadyFileKey(worksheetFileKey);
    } catch (error) {
      if (error instanceof Error && error.name === "RenderingCancelledException") {
        return;
      }

      if (renderVersion !== worksheetPdfRenderVersionRef.current) {
        return;
      }

      setWorksheetPdfError(
        error instanceof Error
          ? error.message
          : "Unable to render this PDF page on the whiteboard.",
      );
    } finally {
      if (renderVersion === worksheetPdfRenderVersionRef.current) {
        worksheetPdfRenderTaskRef.current = null;
        setIsWorksheetPdfLoading(false);
      }
    }
  }, [
    worksheetPageNumber,
    worksheetQuestionSize.height,
    worksheetQuestionSize.width,
    worksheetPdfDocument,
    worksheetFileKey,
  ]);

  useEffect(() => {
    if (isPinching || isTrackpadZooming) {
      worksheetPdfRenderVersionRef.current += 1;
      worksheetPdfRenderTaskRef.current?.cancel();
      worksheetPdfRenderTaskRef.current = null;
      return;
    }

    if (!worksheetPdfDocument) {
      return;
    }

    let frameId = 0;
    const scheduleRender = () => {
      window.cancelAnimationFrame(frameId);
      frameId = window.requestAnimationFrame(() => {
        void renderWorksheetPdfPage();
      });
    };

    scheduleRender();
    const surface = worksheetSurfaceRef.current;

    if (!surface) {
      return () => window.cancelAnimationFrame(frameId);
    }

    const observer = new ResizeObserver(scheduleRender);
    observer.observe(surface);

    return () => {
      window.cancelAnimationFrame(frameId);
      observer.disconnect();
    };
  }, [isPinching, isTrackpadZooming, renderWorksheetPdfPage, worksheetPdfDocument]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;

    if (!canvas) {
      return;
    }

    canvas.width = worksheetContentSize.width;
    canvas.height = worksheetContentSize.height;

    const context = canvas.getContext("2d");

    if (!context) {
      return;
    }

    context.clearRect(0, 0, canvas.width, canvas.height);
    whiteboardStrokes.forEach((stroke) =>
      drawStroke(context, canvas.height, questionZoom, stroke, canvas.width),
    );

    if (currentStrokeRef.current) {
      drawStroke(
        context,
        canvas.height,
        questionZoom,
        currentStrokeRef.current,
        canvas.width,
      );
    }
  }, [
    activePoints,
    questionZoom,
    whiteboardStrokes,
    worksheetContentSize.height,
    worksheetContentSize.width,
  ]);

  const handleBoardUploadChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file || !onUploadWorksheetFile) {
      return;
    }

    try {
      validateWorksheetFile(file);
      onUploadWorksheetFile(file);
    } catch (error) {
      window.alert(
        error instanceof Error
          ? error.message
          : "Please upload a PNG, JPEG, or PDF worksheet file.",
      );
    }
  };

  const makePoint = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;

    if (!canvas) {
      return null;
    }

    const bounds = canvas.getBoundingClientRect();

    if (!bounds.width || !bounds.height) {
      return null;
    }

    return {
      x: Math.min(Math.max((clientX - bounds.left) / bounds.width, 0), 1),
      y: Math.min(Math.max((clientY - bounds.top) / bounds.height, 0), 1),
    };
  };

  const finishStroke = () => {
    if (!currentStrokeRef.current) {
      return;
    }

    const completedStroke = currentStrokeRef.current;
    currentStrokeRef.current = null;
    strokePointerIdRef.current = null;
    setActivePoints([]);
    onStrokeComplete(completedStroke);
  };

  const startPinch = () => {
    const points = [...panPointersRef.current.values()];
    const canvas = canvasRef.current;
    if (points.length !== 2 || !canvas) return;

    const { center, distance } = getPinchGeometry(points[0], points[1]);
    const bounds = canvas.getBoundingClientRect();
    if (distance < 8 || !bounds.width || !bounds.height) return;

    pinchInteractionRef.current = {
      anchor: getBoardAnchor(center, bounds),
      distance,
      zoom: renderedZoomRef.current,
    };
    panInteractionRef.current = null;
    setIsPinching(true);
  };

  const resetPanInteraction = () => {
    panPointersRef.current.clear();
    panInteractionRef.current = null;
    pinchInteractionRef.current = null;
    pendingPinchAnchorRef.current = null;
    wheelZoomRef.current = null;
    webkitGestureRef.current = null;
    if (trackpadZoomTimerRef.current !== null) {
      clearTimeout(trackpadZoomTimerRef.current);
      trackpadZoomTimerRef.current = null;
    }
    setIsPanning(false);
    setIsPinching(false);
    setIsTrackpadZooming(false);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (isPanMode) {
      const surface = worksheetSurfaceRef.current;
      if (!surface || event.button !== 0) return;

      const point = { x: event.clientX, y: event.clientY };
      if (event.pointerType === "touch") {
        if (panPointersRef.current.size >= 2) return;
        panPointersRef.current.set(event.pointerId, point);
      } else if (panInteractionRef.current || panPointersRef.current.size) {
        return;
      }

      if (panPointersRef.current.size === 2) {
        panInteractionRef.current = null;
        startPinch();
      } else {
        panInteractionRef.current = {
          pointerId: event.pointerId,
          pointerX: point.x,
          pointerY: point.y,
          scrollLeft: surface.scrollLeft,
          scrollTop: surface.scrollTop,
        };
      }
      setIsPanning(true);
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    if (
      event.target !== canvasRef.current ||
      strokePointerIdRef.current !== null ||
      event.button !== 0
    ) return;

    const point = makePoint(event.clientX, event.clientY);

    if (!point) {
      return;
    }

    if (isGeometryTool(selectedTool)) {
      const instrument = geometryInstruments.find((item) => item.owner === role && item.kind === selectedTool);
      if (!instrument?.locked) {
        onGeometryInstrumentChange({
          ...(instrument ?? createGeometryInstrument(selectedTool, role, worksheetContentSize.width, worksheetContentSize.height)),
          x: point.x, y: point.y, visible: true,
        });
      }
      return;
    }

    currentStrokeRef.current = {
      author: role,
      color: currentStrokeColor,
      id: crypto.randomUUID(),
      points: [point],
      size: selectedSize,
      tool: selectedTool,
    };
    strokePointerIdRef.current = event.pointerId;
    setActivePoints([point]);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (isPanMode && panPointersRef.current.has(event.pointerId)) {
      panPointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const points = [...panPointersRef.current.values()];
      if (points.length === 2) {
        const pinch = pinchInteractionRef.current;
        if (!pinch) {
          startPinch();
          return;
        }

        const { center, distance } = getPinchGeometry(points[0], points[1]);
        const zoom = getPinchZoom(pinch.zoom, pinch.distance, distance);
        const pending = { anchor: pinch.anchor, center };
        pendingPinchAnchorRef.current = pending;
        if (zoom === renderedZoomRef.current) {
          applyPinchAnchor(pending);
          pendingPinchAnchorRef.current = null;
        }
        setQuestionZoom(zoom);
        return;
      }
    }

    const panInteraction = panInteractionRef.current;

    if (panInteraction?.pointerId === event.pointerId) {
      const surface = worksheetSurfaceRef.current;

      if (!surface) {
        return;
      }

      surface.scrollLeft =
        panInteraction.scrollLeft - (event.clientX - panInteraction.pointerX);
      surface.scrollTop =
        panInteraction.scrollTop - (event.clientY - panInteraction.pointerY);
      return;
    }

    if (!currentStrokeRef.current || strokePointerIdRef.current !== event.pointerId) {
      return;
    }

    const point = makePoint(event.clientX, event.clientY);

    if (!point) {
      return;
    }

    currentStrokeRef.current = {
      ...currentStrokeRef.current,
      points:
        selectedTool === "pen" || selectedTool === "eraser"
          ? [...currentStrokeRef.current.points, point]
          : [currentStrokeRef.current.points[0], point],
    };
    setActivePoints([...currentStrokeRef.current.points]);
  };

  const finishPointer = (event: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    const wasTouch = panPointersRef.current.delete(event.pointerId);
    if (wasTouch || panInteractionRef.current?.pointerId === event.pointerId) {
      pinchInteractionRef.current = null;
      setIsPinching(false);
      const surface = worksheetSurfaceRef.current;
      const remaining = [...panPointersRef.current.entries()][0];
      panInteractionRef.current = remaining && surface ? {
        pointerId: remaining[0],
        pointerX: remaining[1].x,
        pointerY: remaining[1].y,
        scrollLeft: surface.scrollLeft,
        scrollTop: surface.scrollTop,
      } : null;
      setIsPanning(Boolean(panInteractionRef.current));
    } else if (strokePointerIdRef.current === event.pointerId) {
      if (cancelled) {
        currentStrokeRef.current = null;
        strokePointerIdRef.current = null;
        setActivePoints([]);
      } else {
        finishStroke();
      }
    }

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleTogglePanMode = () => {
    resetPanInteraction();
    currentStrokeRef.current = null;
    strokePointerIdRef.current = null;
    setActivePoints([]);
    setIsPanMode((isMoving) => !isMoving);
  };

  const setClampedQuestionZoom = (nextZoom: number) => {
    wheelZoomRef.current = null;
    setQuestionZoom(clampWorksheetZoom(nextZoom));
    queueBoardResize();
  };

  const handleZoomOut = () => {
    setClampedQuestionZoom(questionZoom - 0.25);
  };

  const handleZoomIn = () => {
    setClampedQuestionZoom(questionZoom + 0.25);
  };

  const handleFitQuestion = () => {
    setClampedQuestionZoom(1);
  };

  const scrollWorksheetSurface = (direction: "left" | "right") => {
    const surface = worksheetSurfaceRef.current;

    if (!surface) {
      return;
    }

    surface.scrollBy({
      behavior: "smooth",
      left:
        direction === "left"
          ? -Math.max(240, surface.clientWidth * 0.55)
          : Math.max(240, surface.clientWidth * 0.55),
    });
  };

  useEffect(() => {
    const surface = worksheetSurfaceRef.current;
    if (!surface) return;

    const zoomAt = (zoom: number, center: PinchPoint, anchor: PinchPoint) => {
      const pending = { anchor, center };
      pendingPinchAnchorRef.current = pending;
      if (zoom === renderedZoomRef.current) {
        applyPinchAnchor(pending);
        pendingPinchAnchorRef.current = null;
      }
      setQuestionZoom(zoom);
    };

    const markZooming = () => {
      setIsTrackpadZooming(true);
      if (trackpadZoomTimerRef.current !== null) clearTimeout(trackpadZoomTimerRef.current);
      trackpadZoomTimerRef.current = setTimeout(() => {
        wheelZoomRef.current = null;
        setIsTrackpadZooming(false);
        trackpadZoomTimerRef.current = null;
      }, 180);
    };

    const getCenter = (event: { clientX?: number; clientY?: number }) => {
      const bounds = surface.getBoundingClientRect();
      return {
        x: event.clientX ?? bounds.left + bounds.width / 2,
        y: event.clientY ?? bounds.top + bounds.height / 2,
      };
    };

    const onWheel = (event: WheelEvent) => {
      const canvas = canvasRef.current;
      if (isPanMode && event.ctrlKey && canvas) {
        // Trackpad pinch is commonly delivered as a Ctrl+wheel event.
        event.preventDefault();
        if (webkitGestureRef.current) return;
        const bounds = canvas.getBoundingClientRect();
        if (!bounds.width || !bounds.height) return;
        const center = getCenter(event);
        const zoom = getWheelZoom(
          wheelZoomRef.current ?? renderedZoomRef.current,
          event.deltaY,
          event.deltaMode,
          surface.clientHeight,
        );
        wheelZoomRef.current = zoom;
        markZooming();
        zoomAt(zoom, center, getBoardAnchor(center, bounds));
        return;
      }

      if (event.shiftKey && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
        event.preventDefault();
        const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? surface.clientWidth : 1;
        surface.scrollLeft += event.deltaY * scale;
      }
    };

    const onGestureStart = (event: Event) => {
      if (!isPanMode) return;
      event.preventDefault();
      // Touchscreen pointers already handle the same gesture on iOS.
      if (panPointersRef.current.size || !canvasRef.current) return;
      const center = getCenter(event as WebkitGestureEvent);
      const bounds = canvasRef.current.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      webkitGestureRef.current = {
        zoom: renderedZoomRef.current,
        anchor: getBoardAnchor(center, bounds),
        center,
      };
      markZooming();
    };

    const onGestureChange = (event: Event) => {
      const gesture = webkitGestureRef.current;
      if (!isPanMode || !gesture) return;
      event.preventDefault();
      const scale = (event as WebkitGestureEvent).scale;
      if (!Number.isFinite(scale) || scale <= 0) return;
      markZooming();
      zoomAt(getGestureZoom(gesture.zoom, scale), gesture.center, gesture.anchor);
    };

    const onGestureEnd = (event: Event) => {
      if (!webkitGestureRef.current) return;
      event.preventDefault();
      webkitGestureRef.current = null;
      markZooming();
    };

    surface.addEventListener("wheel", onWheel, { passive: false });
    surface.addEventListener("gesturestart", onGestureStart, { passive: false });
    surface.addEventListener("gesturechange", onGestureChange, { passive: false });
    surface.addEventListener("gestureend", onGestureEnd, { passive: false });
    return () => {
      surface.removeEventListener("wheel", onWheel);
      surface.removeEventListener("gesturestart", onGestureStart);
      surface.removeEventListener("gesturechange", onGestureChange);
      surface.removeEventListener("gestureend", onGestureEnd);
      if (trackpadZoomTimerRef.current !== null) clearTimeout(trackpadZoomTimerRef.current);
      trackpadZoomTimerRef.current = null;
      wheelZoomRef.current = null;
      webkitGestureRef.current = null;
    };
  }, [applyPinchAnchor, isPanMode]);

  const selectWhiteboardTool = (tool: WhiteboardTool, fitToView = false) => {
    resetPanInteraction();
    setIsPanMode(false);
    setSelectedTool(tool);
    if (!isGeometryTool(tool)) return;
    const previous = geometryInstruments.find((item) => item.owner === role && item.kind === tool);
    if (previous?.visible && !fitToView) return;
    const surface = worksheetSurfaceRef.current;
    const placement = createGeometryInstrument(tool, role, worksheetContentSize.width, worksheetContentSize.height, surface ? {
      left: surface.scrollLeft,
      top: surface.scrollTop,
      width: surface.clientWidth,
      height: surface.clientHeight,
    } : undefined);
    onGeometryInstrumentChange(previous ? {
      ...previous, x: placement.x, y: placement.y, visible: true,
      ...(fitToView ? { size: placement.size, radius: placement.radius } : {}),
    } : placement);
  };

  const renderToolControls = (compact = false) => (
    <div
      aria-label="Drawing tools"
      role="toolbar"
      className={`flex gap-2 ${
        compact
          ? "max-w-full flex-nowrap overflow-x-auto pb-1 [&>*]:shrink-0"
          : "flex-wrap"
      }`}
    >
      {tools.map(([tool, label]) => (
        <button
          className={`min-h-12 rounded-xl border px-4 text-sm font-semibold transition ${
            !isPanMode && selectedTool === tool
              ? "border-blue-400 bg-blue-600 text-white"
              : compact
                ? "border-slate-200 bg-white text-slate-950 shadow-sm hover:bg-slate-50"
                : "border-white/10 bg-white/5 text-white hover:bg-white/10"
          }`}
          key={tool}
          aria-pressed={!isPanMode && selectedTool === tool}
          onClick={() => selectWhiteboardTool(tool)}
          type="button"
        >
          {label}
        </button>
      ))}
      <Button
        onClick={handleTogglePanMode}
        variant={isPanMode ? "primary" : "secondary"}
      >
        {isPanMode ? "Write mode" : "Move board"}
      </Button>
      {CONSULTATION_COLORS.map((color) => (
        <button
          aria-label={`Use color ${color}`}
          className={`h-12 w-12 rounded-full border-2 ${
            selectedColor === color
              ? compact
                ? "border-slate-950"
                : "border-white"
              : compact
                ? "border-slate-200"
                : "border-white/20"
          }`}
          key={color}
          onClick={() => setSelectedColor(color)}
          style={{ backgroundColor: color }}
          type="button"
        />
      ))}
      <select
        className={`min-h-12 rounded-xl border px-3 text-sm font-semibold ${
          compact
            ? "border-slate-200 bg-white text-slate-950"
            : "border-white/10 bg-white/5 text-white"
        }`}
        onChange={(event) => setSelectedSize(Number(event.target.value))}
        value={selectedSize}
      >
        {[2, 4, 8, 12, 16].map((size) => (
          <option className="text-slate-950" key={size} value={size}>
            {size}px
          </option>
        ))}
      </select>
      <Button disabled={!canUndo} onClick={onUndoWhiteboard} variant="secondary">
        Undo
      </Button>
      <Button disabled={!canRedo} onClick={onRedoWhiteboard} variant="secondary">
        Redo
      </Button>
      <Button disabled={!canClear} onClick={onClearWhiteboard} variant="secondary">
        Clear All
      </Button>
      {!compact ? (
        <Button
          disabled={isFullscreenPending}
          onClick={handleToggleBrowserFullscreen}
          variant={isBoardExpanded ? "primary" : "secondary"}
        >
          {fullscreenButtonLabel}
        </Button>
      ) : null}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#07111d] px-4 py-4 text-white lg:px-6">
      <div className="mx-auto flex max-w-[1800px] flex-col gap-4">
        <header className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-black/35 px-4 py-3 shadow-2xl backdrop-blur lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-3 text-lg font-black uppercase tracking-tight">
              <span className="text-2xl text-blue-400">[M]</span>
              Terapi Matematik Online
            </div>
            <div className="rounded-xl bg-white/10 px-4 py-2 text-sm font-bold text-emerald-300">
              Class Code: {joinCode}
            </div>
            <div className="rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold text-white">
              {sessionTitle}
            </div>
            <Badge className="bg-white/10 text-white">{connectionState}</Badge>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="rounded-xl bg-black/35 px-4 py-2 font-semibold">
              Class Timer:{" "}
              <span className="font-mono">{formatSeconds(displayedElapsedSeconds)}</span>
            </div>
            <div className="rounded-xl bg-white/10 px-4 py-2 font-semibold">
              Participants: {participantCount}
            </div>
            <Button onClick={onLeave} variant="danger">
              End Class
            </Button>
          </div>
        </header>

        {roomMessage ? (
          <div className="rounded-2xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">
            {roomMessage}
          </div>
        ) : null}

        <section aria-label="Lesson cameras" className="mx-auto grid w-full max-w-lg grid-cols-2 gap-2 sm:gap-3">
          <ConsultationVideoTile
            label="Tutor"
            participant={tutorParticipant}
            roleLabel="Tutor"
            trackRef={tutorTrackRef}
          />

          <ConsultationVideoTile
            label="Student"
            participant={studentParticipant}
            roleLabel={role === "student" ? "You (Student)" : "Student"}
            trackRef={studentTrackRef}
          />
        </section>

        <section
          aria-label="Question whiteboard"
          className="classroom-question-board"
          data-expanded={isBoardExpanded}
          ref={boardRef}
        >
          <div className="classroom-board-header relative z-30 max-h-[40%] shrink-0 overflow-y-auto rounded-xl bg-white/95 p-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="px-2 py-1 text-xs font-black uppercase tracking-[0.12em] text-slate-950 sm:text-sm">
                  Question whiteboard
                </div>
                {canUploadWorksheet ? (
                  <>
                    <Button
                      disabled={worksheetUploadPending}
                      onClick={() => uploadInputRef.current?.click()}
                    >
                      {worksheetUploadPending ? "Uploading..." : uploadLabel}
                    </Button>
                    <input
                      accept="image/png,image/jpeg,application/pdf,.png,.jpg,.jpeg,.pdf"
                      disabled={worksheetUploadPending}
                      hidden
                      onChange={handleBoardUploadChange}
                      ref={uploadInputRef}
                      type="file"
                    />
                  </>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  aria-expanded={showBoardOptions}
                  className="px-3 sm:hidden"
                  onClick={() => setShowBoardOptions((isVisible) => !isVisible)}
                  variant="secondary"
                >
                  {showBoardOptions ? "Hide options" : "Board options"}
                </Button>
                <Button
                  disabled={isFullscreenPending}
                  onClick={handleToggleBrowserFullscreen}
                  variant={isBoardExpanded ? "primary" : "secondary"}
                >
                  {fullscreenButtonLabel}
                </Button>
                <Button
                  onClick={() => setShowBottomToolbar((isVisible) => !isVisible)}
                  variant="secondary"
                >
                  {showBottomToolbar ? "Hide tools" : "Show tools"}
                </Button>
              </div>
            </div>
            {isExpandedView ? (
              <p className="px-2 py-1 text-xs text-slate-500" role="status">
                Expanded view. Your browser may keep its navigation bar visible.
              </p>
            ) : null}
            <div
              className={`${showBoardOptions ? "flex" : "hidden"} flex-nowrap gap-2 overflow-x-auto py-2 sm:flex sm:flex-wrap [&>*]:shrink-0`}
            >
              {isWorksheetPdf && worksheetFileUrl && worksheetPageCount > 0 ? (
                <div className="flex items-center gap-2 rounded-xl bg-white/90 px-2 py-1 shadow-lg">
                  {role === "teacher" ? (
                    <Button
                      disabled={worksheetPageNumber <= 1}
                      onClick={() => onWorksheetPageChange(worksheetPageNumber - 1)}
                      variant="secondary"
                    >
                      Prev page
                    </Button>
                  ) : null}
                  <span className="px-2 text-sm font-bold text-slate-700">
                    Page {worksheetPageNumber} / {worksheetPageCount}
                  </span>
                  {role === "teacher" ? (
                    <Button
                      disabled={worksheetPageNumber >= worksheetPageCount}
                      onClick={() => onWorksheetPageChange(worksheetPageNumber + 1)}
                      variant="secondary"
                    >
                      Next page
                    </Button>
                  ) : null}
                </div>
              ) : null}
              <div className="flex items-center gap-2 rounded-xl bg-white/90 px-2 py-1 shadow-lg">
                <Button
                  disabled={questionZoom <= 0.5}
                  onClick={handleZoomOut}
                  variant="secondary"
                >
                  Zoom -
                </Button>
                <span className="min-w-14 text-center text-sm font-black text-slate-700">
                  {Math.round(questionZoom * 100)}%
                </span>
                <Button
                  disabled={questionZoom >= 3}
                  onClick={handleZoomIn}
                  variant="secondary"
                >
                  Zoom +
                </Button>
                <Button
                  disabled={questionZoom === 1}
                  onClick={handleFitQuestion}
                  variant="secondary"
                >
                  Fit
                </Button>
              </div>
              <div className="flex items-center gap-2 rounded-xl bg-white/90 px-2 py-1 shadow-lg">
                <span className="px-2 text-sm font-black text-slate-700">
                  Position
                </span>
                {(["left", "center", "right"] as const).map((position) => (
                  <Button
                    key={position}
                    onClick={() => setQuestionPosition(position)}
                    variant={
                      questionPosition === position ? "primary" : "secondary"
                    }
                  >
                    {position === "left"
                      ? "Left"
                      : position === "right"
                        ? "Right"
                        : "Center"}
                  </Button>
                ))}
              </div>
              <div className="flex items-center gap-2 rounded-xl bg-white/90 px-2 py-1 shadow-lg">
                <span className="px-2 text-sm font-black text-slate-700">
                  Move
                </span>
                <Button
                  onClick={handleTogglePanMode}
                  variant={isPanMode ? "primary" : "secondary"}
                >
                  {isPanMode ? "Write" : "Drag"}
                </Button>
                <Button
                  onClick={() => scrollWorksheetSurface("left")}
                  variant="secondary"
                >
                  Left
                </Button>
                <Button
                  onClick={() => scrollWorksheetSurface("right")}
                  variant="secondary"
                >
                  Right
                </Button>
              </div>
              <Button onClick={onUndoWhiteboard} disabled={!canUndo} variant="secondary">
                Undo
              </Button>
              <Button onClick={onRedoWhiteboard} disabled={!canRedo} variant="secondary">
                Redo
              </Button>
              <Button
                disabled={!canClear}
                onClick={onClearWhiteboard}
                variant="secondary"
              >
                Clear board
              </Button>
            </div>
            {isPanMode ? (
              <p className="px-2 py-1 text-xs text-slate-500">
                Drag to move. Pinch on a screen or touchpad to zoom; use two fingers to scroll.
              </p>
            ) : null}
            {activeInstrument ? (
              <GeometryInstrumentPanel
                instrument={activeInstrument}
                onChange={onGeometryInstrumentChange}
                onStrokeComplete={onStrokeComplete}
                color={selectedColor}
                size={selectedSize}
                onFitToView={() => selectWhiteboardTool(activeInstrument.kind, true)}
              />
            ) : null}
          </div>
          {fullscreenErrorMessage ? (
            <div
              className="shrink-0 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-900"
              role="status"
            >
              {fullscreenErrorMessage}
            </div>
          ) : null}
          <div
            className={`${worksheetSurfaceClassName} ${isPanMode ? "touch-none" : ""}`}
            onLostPointerCapture={(event) => finishPointer(event, true)}
            onPointerCancel={(event) => finishPointer(event, true)}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={(event) => finishPointer(event)}
            ref={worksheetSurfaceRef}
            style={{
              backgroundImage:
                "linear-gradient(to right, rgba(15,23,42,0.06) 1px, transparent 1px), linear-gradient(to bottom, rgba(15,23,42,0.06) 1px, transparent 1px)",
              backgroundSize: "28px 28px",
            }}
          >
            <div className={worksheetContentFrameClassName}>
              <div
                className="relative shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
                style={{
                  backgroundImage:
                    "linear-gradient(to right, rgba(15,23,42,0.06) 1px, transparent 1px), linear-gradient(to bottom, rgba(15,23,42,0.06) 1px, transparent 1px)",
                  backgroundSize: "28px 28px",
                  height: worksheetContentSize.height,
                  width: worksheetContentSize.width,
                }}
              >
                <div
                  className={`pointer-events-none absolute inset-0 flex items-center ${worksheetQuestionPositionClassName}`}
                >
                  {!worksheet?.file_path ? (
                    <div className="mx-6 max-w-md rounded-2xl border border-dashed border-blue-300 bg-blue-50 px-5 py-4 text-center text-sm font-semibold text-slate-700">
                      {role === "teacher"
                        ? "Upload a PNG, JPEG, or PDF question to turn this board into a writable worksheet."
                        : "Waiting for the teacher to upload a question page."}
                    </div>
                  ) : !worksheetFileUrl ? (
                    <p className="rounded-2xl bg-white px-5 py-4 text-sm font-semibold text-slate-500 shadow-lg">
                      Preparing question page...
                    </p>
                  ) : isWorksheetImage ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      alt={worksheet.file_name ?? "Uploaded question page"}
                      className="rounded-lg bg-white object-contain shadow-lg"
                      onLoad={(event) => {
                        setImageNaturalSize({
                          height: event.currentTarget.naturalHeight,
                          key: worksheetFileKey,
                          width: event.currentTarget.naturalWidth,
                        });
                      }}
                      style={{
                        height: worksheetQuestionSize.height,
                        width: worksheetQuestionSize.width,
                      }}
                      src={worksheetFileUrl}
                    />
                  ) : isWorksheetPdf ? (
                    <canvas
                      className="rounded-lg bg-white shadow-lg"
                      ref={worksheetPdfCanvasRef}
                      style={{
                        height: worksheetQuestionSize.height,
                        width: worksheetQuestionSize.width,
                      }}
                    />
                  ) : (
                    <a
                      className="pointer-events-auto rounded-2xl bg-white px-5 py-4 text-sm font-bold text-blue-700 underline shadow-lg"
                      href={worksheetFileUrl}
                      rel="noreferrer"
                      target="_blank"
                    >
                      Open uploaded question file
                    </a>
                  )}
                  {isWorksheetPdf &&
                  isWorksheetPdfLoading &&
                  worksheetPdfCanvasReadyFileKey !== worksheetFileKey ? (
                    <div className="absolute inset-0 flex items-center justify-center bg-white/70 text-sm font-semibold text-slate-500">
                      Rendering question page...
                    </div>
                  ) : null}
                  {isWorksheetPdf && worksheetPdfError ? (
                    <div className="absolute inset-x-6 bottom-6 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">
                      {worksheetPdfError}
                    </div>
                  ) : null}
                </div>
                <canvas
                  className={`absolute inset-0 z-10 h-full w-full touch-none ${
                    isPanMode
                      ? isPanning
                        ? "cursor-grabbing"
                        : "cursor-grab"
                      : "cursor-crosshair"
                  }`}
                  ref={canvasRef}
                />
                <GeometryInstruments
                  instruments={geometryInstruments}
                  role={role}
                  width={worksheetContentSize.width}
                  height={worksheetContentSize.height}
                  color={selectedColor}
                  size={selectedSize}
                  interactive={!isPanMode}
                  lineScale={questionZoom}
                  onChange={onGeometryInstrumentChange}
                  onStrokeComplete={onStrokeComplete}
                  onSelect={(kind) => { resetPanInteraction(); setIsPanMode(false); setSelectedTool(kind); }}
                />
              </div>
            </div>
          </div>
          {isBoardExpanded && showBottomToolbar ? (
            <div className="relative z-30 min-w-0 shrink-0 rounded-2xl border border-slate-200 bg-white/95 p-2 shadow-lg">
              <p className="mb-1 text-xs font-semibold text-slate-500 sm:hidden">
                Tools: swipe for more
              </p>
              {renderToolControls(true)}
            </div>
          ) : null}
        </section>

        <footer className="grid gap-3 rounded-2xl border border-white/10 bg-black/40 p-3 shadow-2xl backdrop-blur xl:grid-cols-[1fr_auto_auto] xl:items-center">
          {showBottomToolbar ? renderToolControls() : null}

          <div className="rounded-xl bg-white/5 px-5 py-3 text-sm">
            <p className="text-white/70">Time Left</p>
            <p className="font-mono text-lg font-bold">
              {formatSeconds(displayedElapsedSeconds)}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button disabled={isBusy} onClick={onToggleMicrophone} variant="secondary">
              {microphoneEnabled ? "Mute Mic" : "Unmute Mic"}
            </Button>
            <Button disabled={isBusy} onClick={onToggleCamera} variant="secondary">
              {cameraEnabled ? "Turn Camera Off" : "Turn Camera On"}
            </Button>
            <Button>Submit Answer</Button>
          </div>
        </footer>
      </div>
    </div>
  );
}
