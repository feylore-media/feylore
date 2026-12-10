import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Select } from "../primitives";

type Detector = {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
};
type DetectorConstructor = {
  new (options: { formats: string[] }): Detector;
  getSupportedFormats(): Promise<string[]>;
};

/** Emits decoded text only. No URLs, domain interpretation, network requests or auto-submission. */
export default function IdentifierScanner({
  onDetected,
  onClose,
}: {
  onDetected: (value: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("common");
  const video = useRef<HTMLVideoElement>(null);
  const callback = useRef(onDetected);
  callback.current = onDetected;
  const [device, setDevice] = useState("");
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [error, setError] = useState(false);
  const [track, setTrack] = useState<MediaStreamTrack | null>(null);
  const [torch, setTorch] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);

  useEffect(() => {
    let cancelled = false,
      detected = false;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controls: { stop(): void } | undefined;
    const stop = () => {
      clearTimeout(timer);
      controls?.stop();
      stream?.getTracks().forEach((t) => t.stop());
    };
    const emit = (value: string) => {
      if (cancelled || detected) return;
      detected = true;
      stop();
      callback.current(value);
    };
    setError(false);
    setTorchSupported(false);
    setTorch(false);
    void (async () => {
      try {
        if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
          throw new Error("camera unavailable");
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: device
            ? { deviceId: { exact: device } }
            : { facingMode: { ideal: "environment" } },
        });
        if (cancelled) {
          stop();
          return;
        }
        const element = video.current!;
        element.srcObject = stream;
        await element.play();
        if (cancelled) {
          stop();
          return;
        }
        const currentTrack = stream.getVideoTracks()[0]!;
        setTrack(currentTrack);
        setTorchSupported(
          Boolean(
            (
              currentTrack.getCapabilities() as MediaTrackCapabilities & {
                torch?: boolean;
              }
            ).torch,
          ),
        );
        setDevices(
          (await navigator.mediaDevices.enumerateDevices()).filter(
            (d) => d.kind === "videoinput",
          ),
        );
        const Native = (
          globalThis as typeof globalThis & {
            BarcodeDetector?: DetectorConstructor;
          }
        ).BarcodeDetector;
        const formats = ["ean_13", "upc_a", "qr_code"];
        const supported = Native
          ? await Native.getSupportedFormats().catch(() => [])
          : [];
        if (cancelled) {
          stop();
          return;
        }
        if (Native && formats.every((f) => supported.includes(f))) {
          const detector = new Native({ formats });
          const decode = async () => {
            if (cancelled || detected) return;
            try {
              const results = await detector.detect(element);
              if (results[0]) emit(results[0].rawValue);
            } catch {
              /* A frame can be unavailable while the camera adjusts. */
            }
            if (!cancelled && !detected)
              timer = setTimeout(() => void decode(), 250);
          };
          void decode();
        } else {
          const { BrowserMultiFormatReader } = await import("@zxing/browser");
          if (cancelled) {
            stop();
            return;
          }
          controls =
            await new BrowserMultiFormatReader().decodeFromVideoElement(
              element,
              (result) => {
                if (result) emit(result.getText());
              },
            );
          if (cancelled || detected) stop();
        }
      } catch {
        stop();
        if (!cancelled) setError(true);
      }
    })();
    return () => {
      cancelled = true;
      stop();
    };
  }, [device]);

  async function toggleTorch() {
    try {
      await track?.applyConstraints({
        advanced: [{ torch: !torch } as MediaTrackConstraintSet],
      });
      setTorch(!torch);
    } catch {
      setTorchSupported(false);
    }
  }
  return (
    <div>
      <p>{t("scannerLocalHelp")}</p>
      {error && <p role="status">{t("scannerUnavailable")}</p>}
      <video
        ref={video}
        hidden={error}
        muted
        playsInline
        aria-label={t("scannerPreview")}
        style={{ width: "100%", maxHeight: "40vh" }}
      />
      {devices.length > 1 && (
        <label>
          {t("scannerCamera")}
          <Select value={device} onChange={(e) => setDevice(e.target.value)}>
            <option value="">{t("scannerRearCamera")}</option>
            {devices.map((d, i) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || t("scannerCameraNumber", { number: i + 1 })}
              </option>
            ))}
          </Select>
        </label>
      )}
      {torchSupported && !error && (
        <Button
          type="button"
          aria-pressed={torch}
          onClick={() => void toggleTorch()}
        >
          {t("scannerTorch")}
        </Button>
      )}
      <Button type="button" onClick={onClose}>
        {t("scannerClose")}
      </Button>
    </div>
  );
}
