import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { X } from "lucide-react";
import { t } from "../lib/i18n.js";
import { Button, Notice } from "./ui.jsx";

const MAX_SIDE = 800;

/** Uses the browser's own QR reader where there is one, and jsQR everywhere else. */
async function makeReader() {
  try {
    if (window.BarcodeDetector && (await window.BarcodeDetector.getSupportedFormats()).includes("qr_code")) {
      const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
      return async (canvas) => (await detector.detect(canvas))[0]?.rawValue || "";
    }
  } catch {
    // Some browsers list it without supporting it.
  }
  const { default: jsQR } = await import("jsqr");
  return async (canvas, context) => {
    const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(data, width, height, { inversionAttempts: "dontInvert" })?.data || "";
  };
}

function cameraProblem(err) {
  if (err?.name === "NotAllowedError") return t("The camera is blocked. Allow it for this site in your browser, then try again.");
  if (err?.name === "NotFoundError" || !navigator.mediaDevices) return t("No camera was found on this device.");
  return t("The camera couldn't be started. Another app may be using it.");
}

/** Shows the camera and calls `onText` with every QR code it reads, until it's closed. */
export default function Scanner({ onText, onClose, children }) {
  const videoRef = useRef(null);
  const handler = useRef(onText);
  handler.current = onText;
  const [problem, setProblem] = useState("");

  useEffect(() => {
    let open = true;
    let stream;
    let timer;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });

    async function start() {
      const camera = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      if (!open) return camera.getTracks().forEach((track) => track.stop());
      stream = camera;
      const video = videoRef.current;
      video.srcObject = stream;
      await video.play().catch(() => {});
      const readCode = await makeReader();
      const look = async () => {
        if (!open) return;
        if (video.videoWidth) {
          const scale = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
          canvas.width = Math.round(video.videoWidth * scale);
          canvas.height = Math.round(video.videoHeight * scale);
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          const text = await readCode(canvas, context).catch(() => "");
          if (text && open) handler.current(text);
        }
        timer = setTimeout(look, 60);
      };
      look();
    }
    start().catch((err) => open && setProblem(cameraProblem(err)));
    return () => {
      open = false;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  return (
    <div className="scanner">
      {problem ? <Notice tone="bad" title={problem} /> : <video ref={videoRef} muted playsInline aria-label={t("Camera view")} />}
      {children}
      <Button small icon={X} onClick={onClose}>
        {t("Close the camera")}
      </Button>
    </div>
  );
}

/** Plays texts as a loop of QR codes, for data that doesn't fit in one. */
export function LoopingQr({ frames, label }) {
  const [images, setImages] = useState([]);
  const [at, setAt] = useState(0);
  useEffect(() => {
    let open = true;
    setImages([]);
    Promise.all(frames.map((f) => QRCode.toDataURL(f, { width: 560, margin: 2, errorCorrectionLevel: "L" })))
      .then((made) => open && setImages(made))
      .catch(() => {});
    return () => {
      open = false;
    };
  }, [frames]);
  useEffect(() => {
    if (images.length < 2) return undefined;
    const timer = setInterval(() => setAt((n) => (n + 1) % images.length), 200);
    return () => clearInterval(timer);
  }, [images]);
  return images.length ? <img className="looping-qr" src={images[at % images.length]} alt={label} /> : <span className="looping-qr qr-blank" />;
}
