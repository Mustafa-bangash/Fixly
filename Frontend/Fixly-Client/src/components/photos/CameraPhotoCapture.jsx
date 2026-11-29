import { useEffect, useRef, useState } from 'react';

const frameLimit = 1920;
const cameraError = 'Unable to open the camera. Check camera permissions or choose a photo from your device.';

function releaseCamera(session) {
  const current = session.current;
  session.current = null;
  current?.stream?.getTracks().forEach(track => track.stop());
}

export default function CameraPhotoCapture({ onPhoto, button }) {
  const [open, setOpen] = useState(false);
  const [stream, setStream] = useState(null);
  const [ready, setReady] = useState(false);
  const [encoding, setEncoding] = useState(false);
  const [error, setError] = useState('');
  const session = useRef(null);
  const video = useRef(null);

  useEffect(() => {
    const currentVideo = video.current;
    if (!stream || !currentVideo) return;
    currentVideo.srcObject = stream;
    return () => { currentVideo.srcObject = null; };
  }, [stream]);

  useEffect(() => {
    function pageHidden() {
      releaseCamera(session);
      setOpen(false);
      setStream(null);
      setReady(false);
      setEncoding(false);
    }
    window.addEventListener('pagehide', pageHidden);
    return () => {
      window.removeEventListener('pagehide', pageHidden);
      releaseCamera(session);
    };
  }, []);

  function closeCamera() {
    releaseCamera(session);
    setOpen(false);
    setStream(null);
    setReady(false);
    setEncoding(false);
  }

  async function openCamera() {
    if (session.current) return;
    const attempt = { stream: null, encoding: false };
    session.current = attempt;
    setError('');
    setOpen(true);
    try {
      const camera = await window.navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: frameLimit }, height: { ideal: frameLimit } },
      });
      if (session.current !== attempt) {
        camera.getTracks().forEach(track => track.stop());
        return;
      }
      attempt.stream = camera;
      setStream(camera);
    } catch {
      if (session.current !== attempt) return;
      closeCamera();
      setError(cameraError);
    }
  }

  function capturePhoto() {
    const attempt = session.current;
    const frame = video.current;
    if (!attempt || attempt.encoding || !ready || !frame?.videoWidth || !frame.videoHeight) return;
    attempt.encoding = true;
    setEncoding(true);
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, frameLimit / Math.max(frame.videoWidth, frame.videoHeight));
    canvas.width = Math.max(1, Math.round(frame.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(frame.videoHeight * scale));

    function finish(blob) {
      canvas.width = canvas.height = 0;
      if (session.current !== attempt) return;
      if (!blob?.size) {
        attempt.encoding = false;
        setEncoding(false);
        setError('Unable to take the photo. Please try again.');
        return;
      }
      closeCamera();
      onPhoto(new File([blob], 'camera.jpg', { type: blob.type }));
    }

    try {
      canvas.getContext('2d').drawImage(frame, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(finish, 'image/jpeg', 0.85);
    } catch {
      finish(null);
    }
  }

  if (!globalThis.window?.navigator?.mediaDevices?.getUserMedia) return null;

  return (
    <div className="min-w-0 space-y-2">
      {open ? <>
        <video ref={video} autoPlay playsInline muted aria-label="Camera preview"
          className="max-h-72 w-full rounded-lg bg-navy object-contain" onLoadedData={() => setReady(true)} />
        {!ready && <p role="status" className="text-sm">Opening camera…</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={!ready || encoding} onClick={capturePhoto}>
            {encoding ? 'Preparing photo…' : 'Capture photo'}
          </button>
          <button type="button" className={button} onClick={closeCamera}>Close camera</button>
        </div>
      </> : <button type="button" className={button} onClick={openCamera}>Take a photo</button>}
      {error && <p role="alert" className="text-sm">{error}</p>}
    </div>
  );
}
