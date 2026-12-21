import { useRef, useState } from 'react';
import { UploadCloud } from 'lucide-react';
import { useSync } from '../context/SyncContext.jsx';
import { ACCEPT_ATTR } from '../utils/fileRules.js';
import { DeviceIcon } from './ui.jsx';

export function TargetPicker() {
  const { otherDevices, targetDeviceId, setTargetDeviceId } = useSync();
  if (!otherDevices.length) return null;
  return (
    <div className="flex items-center gap-2 text-sm">
      <label htmlFor="target" className="text-slate-500 dark:text-slate-400">Send to</label>
      <select id="target" className="input !w-auto !py-1.5" value={targetDeviceId} onChange={(e) => setTargetDeviceId(e.target.value)}>
        {otherDevices.map((d) => (
          <option key={d.id} value={d.id}>
            {d.deviceName} {d.connectionStatus === 'online' ? '(online)' : '(offline)'}
          </option>
        ))}
      </select>
    </div>
  );
}

export default function DropZone({ compact = false }) {
  const { sendFiles, config } = useSync();
  const inputRef = useRef(null);
  const [over, setOver] = useState(false);

  const pick = (files) => files?.length && sendFiles(files);

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        pick(e.dataTransfer.files);
      }}
      className={`rounded-2xl border-2 border-dashed text-center transition ${compact ? 'p-5' : 'p-10'} ${over ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/10' : 'border-slate-300 dark:border-slate-700'}`}
    >
      <UploadCloud className="mx-auto h-8 w-8 text-brand-600" />
      <p className="mt-2 font-medium">Drag & drop files here</p>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        PDF, images, documents, ZIP and video · up to {Math.round(config.maxFileSizeBytes / 1048576)} MB
      </p>
      <input ref={inputRef} type="file" multiple accept={ACCEPT_ATTR} className="sr-only" id="file-input" onChange={(e) => { pick(e.target.files); e.target.value = ''; }} />
      <button className="btn-primary mt-4" onClick={() => inputRef.current?.click()}>
        Choose files
      </button>
    </div>
  );
}

export { DeviceIcon };
