const KEY = 'syncdrop_device_id';

export function getDeviceIdentifier() {
  let id = null;
  try {
    id = localStorage.getItem(KEY);
  } catch {}
  if (!id) {
    id = crypto.randomUUID();
    try {
      localStorage.setItem(KEY, id);
    } catch {}
  }
  return id;
}

export function detectDeviceInfo() {
  const ua = navigator.userAgent;
  const isTablet = /iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua));
  const isPhone = !isTablet && /iPhone|Android|Mobile/i.test(ua);
  const os = /Windows/i.test(ua) ? 'Windows' : /Android/i.test(ua) ? 'Android' : /iPhone|iPad|iOS/i.test(ua) ? 'iOS' : /Mac OS/i.test(ua) ? 'macOS' : /Linux/i.test(ua) ? 'Linux' : 'Unknown OS';
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const deviceType = isTablet ? 'tablet' : isPhone ? 'phone' : os === 'Windows' || os === 'Linux' ? 'desktop' : 'laptop';
  return { deviceName: `${browser} on ${os}`, deviceType, deviceIdentifier: getDeviceIdentifier() };
}
