// Fondasi i18n (Fase I): kamus statis per-bahasa + t(key, params).
// Bahasa tersimpan di localStorage['np:lang'] ('id' | 'en'), default 'id' —
// perilaku lama tidak berubah bagi pengguna yang belum memilih.
// Saat ini hanya halaman Jaringan yang memakai modul ini (bukti pola);
// halaman lain menyusul bertahap dengan kunci mengikuti pola yang sama.

const DICT = {
  id: {
    'nav.title': 'Jaringan',
    'nav.desc': 'Kelola akses publik lewat tunnel dan alokasi port setiap server.',
    'nav.pillConnected': 'Terhubung',
    'nav.pillOffline': 'Offline',
    'nav.refresh': 'Muat ulang',
    'tunnel.start': 'Aktifkan tunnel',
    'tunnel.stop': 'Hentikan tunnel',
    'tunnel.restart': 'Restart tunnel',
    'tunnel.stopConfirm': 'Hentikan Quick Tunnel? Panel tidak akan bisa diakses dari internet sampai diaktifkan kembali.',
    'tunnel.stopConfirmTitle': 'Hentikan tunnel',
    'common.stop': 'Hentikan',
    'tunnel.online': 'Online',
    'tunnel.publicAddr': 'Alamat publik',
    'tunnel.copy': 'Salin',
    'tunnel.open': 'Buka panel',
    'tunnel.notActive': 'Tunnel belum aktif. Aktifkan agar panel dan server dapat diakses dari internet.',
    'tunnel.auto': 'Aktifkan otomatis saat panel mulai',
    'tunnel.autoOn': 'Tunnel akan aktif otomatis',
    'tunnel.autoOff': 'Auto-start tunnel dimatikan',
    'tunnel.copied': 'Disalin ke papan klip',
    'tunnel.copyFailed': 'Gagal menyalin',
    'tunnel.statusToast': 'Tunnel: {status}',
    'mode.titleQuick': 'Cloudflare Quick Tunnel',
    'mode.titleToken': 'Named Tunnel (token)',
    'mode.titleNamed': 'Named Tunnel (config lokal)',
    'mode.titleTailscale': 'Tailscale Funnel',
    'mode.noteToken': 'Mode token aktif dari env server. Token hanya ditampilkan ter-mask; ubah hanya di file env lalu restart service panel.',
    'mode.noteNamed': 'Mode config lokal aktif dari env server (~/.cloudflared/config.yml). Ubah hanya lewat env/config server lalu restart service panel.',
    'mode.noteTailscale': 'Tailscale Funnel aktif dari env server (TUNNEL_MODE=tailscale). URL tetap selama tailnet sama; berhenti dari panel menjalankan funnel reset.',
    'mode.noteQuick': 'Quick Tunnel memakai subdomain acak <b>trycloudflare.com</b> yang berubah setiap restart. Tidak memerlukan akun Cloudflare, tetapi bukan untuk produksi jangka panjang.',
    'host.title': 'Lalu lintas host',
    'host.in': 'masuk',
    'host.out': 'keluar',
    'host.totalIn': 'Total masuk',
    'host.totalOut': 'Total keluar',
    'host.publicServers': 'Server publik',
    'status.title': 'Status tunnel',
    'status.modeActive': 'Mode aktif',
    'status.source': 'Sumber mode',
    'status.sourceEnv': 'Env server (systemd)',
    'status.sourceDefault': 'Default panel (tanpa env)',
    'status.publicUrl': 'URL publik (env)',
    'status.token': 'Token tunnel',
    'status.tokenUnset': 'Tidak terisi',
    'status.note': 'Mode & token dikelola lewat file env server ~/.config/nodepanel/env (TUNNEL_MODE, TUNNEL_TOKEN, PUBLIC_URL), bukan dari panel. Ubah di sana lalu restart service panel. Token tidak pernah ditampilkan utuh.',
    'ports.title': 'Port & akses aplikasi',
    'ports.proxyNote': 'Reverse proxy /s/<server>/',
    'ports.colServer': 'Server',
    'ports.colPort': 'Port',
    'ports.colStatus': 'Status',
    'ports.colPublic': 'Publik',
    'ports.colAddress': 'Alamat',
    'ports.waitingTunnel': 'menunggu tunnel',
    'ports.copyTitle': 'Salin',
    'ports.openTitle': 'Buka',
    'ports.publicOn': 'Server dapat diakses publik',
    'ports.publicOff': 'Akses publik dimatikan',
    'ports.publicAria': 'Akses publik {name}',
    'ports.empty': 'Belum ada server.',
    'net.banner': 'Aplikasi harus mendengarkan port yang ditetapkan (env PORT) di 127.0.0.1. Panel meneruskan request HTTP dan WebSocket ke port tersebut.',
  },
  en: {
    'nav.title': 'Network',
    'nav.desc': 'Manage public access via tunnel and per-server port allocation.',
    'nav.pillConnected': 'Connected',
    'nav.pillOffline': 'Offline',
    'nav.refresh': 'Reload',
    'tunnel.start': 'Start tunnel',
    'tunnel.stop': 'Stop tunnel',
    'tunnel.restart': 'Restart tunnel',
    'tunnel.stopConfirm': 'Stop the Quick Tunnel? The panel will not be reachable from the internet until it is started again.',
    'tunnel.stopConfirmTitle': 'Stop tunnel',
    'common.stop': 'Stop',
    'tunnel.online': 'Online',
    'tunnel.publicAddr': 'Public address',
    'tunnel.copy': 'Copy',
    'tunnel.open': 'Open panel',
    'tunnel.notActive': 'Tunnel is not active yet. Start it so the panel and servers can be reached from the internet.',
    'tunnel.auto': 'Start automatically when the panel boots',
    'tunnel.autoOn': 'Tunnel will start automatically',
    'tunnel.autoOff': 'Tunnel auto-start is off',
    'tunnel.copied': 'Copied to clipboard',
    'tunnel.copyFailed': 'Failed to copy',
    'tunnel.statusToast': 'Tunnel: {status}',
    'mode.titleQuick': 'Cloudflare Quick Tunnel',
    'mode.titleToken': 'Named Tunnel (token)',
    'mode.titleNamed': 'Named Tunnel (local config)',
    'mode.titleTailscale': 'Tailscale Funnel',
    'mode.noteToken': 'Token mode is active from the server env. The token is only shown masked; change it in the env file and restart the panel service.',
    'mode.noteNamed': 'Local-config mode is active from the server env (~/.cloudflared/config.yml). Change it via server env/config and restart the panel service.',
    'mode.noteTailscale': 'Tailscale Funnel is active from the server env (TUNNEL_MODE=tailscale). The URL stays fixed while the tailnet stays the same; stopping from the panel runs funnel reset.',
    'mode.noteQuick': 'Quick Tunnel uses a random <b>trycloudflare.com</b> subdomain that changes on every restart. No Cloudflare account is required, but it is not for long-term production.',
    'host.title': 'Host traffic',
    'host.in': 'in',
    'host.out': 'out',
    'host.totalIn': 'Total in',
    'host.totalOut': 'Total out',
    'host.publicServers': 'Public servers',
    'status.title': 'Tunnel status',
    'status.modeActive': 'Active mode',
    'status.source': 'Mode source',
    'status.sourceEnv': 'Server env (systemd)',
    'status.sourceDefault': 'Panel default (no env)',
    'status.publicUrl': 'Public URL (env)',
    'status.token': 'Tunnel token',
    'status.tokenUnset': 'Not set',
    'status.note': 'Mode & token are managed via the server env file ~/.config/nodepanel/env (TUNNEL_MODE, TUNNEL_TOKEN, PUBLIC_URL), not from the panel. Change it there and restart the panel service. The token is never shown in full.',
    'ports.title': 'App ports & access',
    'ports.proxyNote': 'Reverse proxy /s/<server>/',
    'ports.colServer': 'Server',
    'ports.colPort': 'Port',
    'ports.colStatus': 'Status',
    'ports.colPublic': 'Public',
    'ports.colAddress': 'Address',
    'ports.waitingTunnel': 'waiting for tunnel',
    'ports.copyTitle': 'Copy',
    'ports.openTitle': 'Open',
    'ports.publicOn': 'Server is now publicly accessible',
    'ports.publicOff': 'Public access is off',
    'ports.publicAria': 'Public access for {name}',
    'ports.empty': 'No servers yet.',
    'net.banner': 'Apps must listen on their assigned port (env <b>PORT</b>) at 127.0.0.1. The panel forwards HTTP and WebSocket requests to that port.',
  },
};

export function currentLang() {
  try {
    const v = localStorage.getItem('np:lang');
    return v === 'en' ? 'en' : 'id';
  } catch {
    return 'id';
  }
}

export function setLang(lang) {
  try { localStorage.setItem('np:lang', lang === 'en' ? 'en' : 'id'); } catch {}
}

export function t(key, params = {}) {
  const dict = DICT[currentLang()] || DICT.id;
  let s = dict[key] ?? DICT.id[key] ?? key;
  for (const [k, v] of Object.entries(params)) s = s.split(`{${k}}`).join(String(v));
  return s;
}
