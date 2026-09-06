
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '.env') });
const haxballjs = require('haxball.js').default;
const { initDB, migrate, dbGet } = require('./src/db');
const { startWebServer } = require('./src/web');
const { initMatchMechanics } = require('./src/match');
const match = require('./src/match');
const { initCommands } = require('./src/commands');
const { initState, getState, setState, ownerRoleFor } = require('./src/playerState');
const { COLORS } = require('./src/styles');
const onboarding = require('./src/onboarding');
const bans = require('./src/bans');
const mutes = require('./src/mutes');
const { logInfo, logError, logPlayer } = require('./src/logger');
const { metrics } = require('./src/metrics');
const vip = require('./src/vip');
const replays = require('./src/replays');
const dbBackup = require('./src/dbBackup');
const { createJoinGate } = require('./src/joinGate');
const { startSlotWatch } = require('./src/slotWatch');
const { getTeamService } = require('./src/team');

const VIP_WELCOME_COOLDOWN_MS = 60 * 1000;
const vipWelcomeCooldown = new Map();
const JOIN_CHECK_TIMEOUT_MS = 400;

function withTimeout(p, ms, tag) {
    return Promise.race([
        p,
        new Promise((_, reject) => setTimeout(() => reject(new Error(tag + ' timeout')), ms))
    ]);
}

console.log('Haxball Turnuva Sunucusu Baslatiliyor...');
logInfo('boot', 'Sunucu baslatiliyor');
metrics.inc('boot');

if (!process.env.JWT_SECRET) {
    console.error('HATA: JWT_SECRET .env dosyasinda tanimli degil!');
    process.exit(1);
}
if (!process.env.ADMIN_PASSWORD) {
    console.error('HATA: ADMIN_PASSWORD .env dosyasinda tanimli degil!');
    process.exit(1);
}
if (process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.length < 8) {
    console.warn('UYARI: ADMIN_PASSWORD cok kisa (8+ karakter onerilir). Guclu bir sifre ekleyin.');
}

if (!process.env.ADMIN_JWT_SECRET) {
    console.error('HATA: ADMIN_JWT_SECRET .env dosyasinda tanimli degil!');
    console.error('Admin panel JWT siri, kullanici JWT sirindan AYRI olmalidir.');
    console.error('Uretmek icin: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'base64url\'))"');
    process.exit(1);
}

initDB();

// Aktif oda referansı (gracefulShutdown module scope'tan erişebilsin diye;
// `room` aksi halde boot() içindeki then-callback scope'unda kapalı kalır).
let activeRoom = null;

async function boot() {

    await migrate();
    console.log('Veritabani migrasyonu tamam.');
    // Faz 2: kimlik periyodik bakimi (gunluk purge + null-auth ozeti; require aninda baslamaz).
    try { require('./src/identity').startIdentityMaintenance(); } catch (e) { try { logError('identity.maintenance', e); } catch (e2) { } }
    // Helper tier pasiflik bakimi (gunluk, 10 gun; identity maintenance yaninda).
    try { require('./src/helper').startHelperPassivityMaintenance(); } catch (e) { try { logError('helper.maintenance', e); } catch (e2) { } }

    replays.cleanup();

    const onMaintenance = () => {
        try { replays.cleanup(); } catch (e) { logError('dbBackup.maintenance', e); }
    };
    try {
        dbBackup.pruneOldBackups();
        await dbBackup.verifyLatestBackup();
        await dbBackup.runMaintenanceCycle({ onMaintenance });
        dbBackup.startBackupScheduler({ onMaintenance });
    } catch (e) {
        logError('dbBackup.boot', e);
    }

    const port = parseInt(process.env.PORT, 10) || 3000;

    // Port kullanımdaysa eski instance'ı öldür (developers için)
    try {
        const { execSync } = require('child_process');
        const out = execSync(`netstat -ano -p TCP | findstr ":${port}" | findstr "LISTENING"`, { encoding: 'utf8', timeout: 5000 });
        const match = out.trim().match(/(\d+)\s*$/m);
        if (match) {
            const oldPid = parseInt(match[1], 10);
            if (oldPid && oldPid !== process.pid) {
                console.log(`Port ${port} PID ${oldPid} tarafından kullanılıyor, öldürülüyor...`);
                try { execSync(`taskkill /F /PID ${oldPid} /T`, { stdio: 'ignore', timeout: 5000 }); } catch (e) {}
                await new Promise(r => setTimeout(r, 1500));
                console.log('Eski instance temizlendi, devam ediliyor...');
            }
        }
    } catch (e) { /* port boş, devam et */ }

    startWebServer(port);

    const token = process.env.HAXBALL_TOKEN;
    if (!token || token === 'YOUR_TOKEN_HERE' || token.length < 20) {
        console.error('HATA: HAXBALL_TOKEN gecersiz veya eksik!');
        console.error('.env dosyasina HAXBALL_TOKEN=tokeniniz satiri ekleyin.');
        console.error('Token almak icin: https://www.haxball.com/headlesstoken');
        process.exit(1);
    }

    await haxballjs().then((HBInit) => {
    console.log('Haxball Sunucusu baslatiliyor...');

    const room = HBInit({
        roomName: '⚽👑🔥ᗷᗩᗩᗩ ᖴᑌTᔕᗩᒪ-Ağır Acemi 1',
        maxPlayers: 15,
        public: true,

        noPlayer: true,
        playerName: 'Adminbot', 
        geo: { code: 'TR', lat: 39.0, lon: 35.0 },
        token,

        password: process.env.ROOM_PASSWORD || undefined
    });

    activeRoom = room;

    initMatchMechanics(room);
    initCommands(room);
    startSlotWatch(room);

    room.onPlayerJoin = function(player) {
        if (!player) return;

        const normName = String(player.name || '').replace(/\u0130/g, 'i').toLowerCase().trim();
        if (normName) {
            try {
                const eski = (room.getPlayerList() || []).find(p =>
                    p && p.id !== player.id && p.id !== 0 &&
                    String(p.name || '').replace(/\u0130/g, 'i').toLowerCase().trim() === normName
                );
                if (eski) {
                    console.log(`[DupName] ${player.name} atildi (eski: ${eski.name}, auth: ${player.auth || '-'})`);
                    try { room.sendAnnouncement('Bu isim odada zaten kullaniliyor. Ayni isimle girilemez.', player.id, 0xFF5555, 'bold', 2); } catch (e) {  }
                    try { room.kickPlayer(player.id, 'Ayni isim odada zaten kullaniliyor.', false); } catch (e) {  }
                    logPlayer('JOIN_REJECT', player);
                    return;
                }
            } catch (e) {
                logError('join.duplicateName', e);
            }
        }

        initState(player.id);
        // Faz 2: canli eszamanlilik kumesi (memory-only, O(1); join yolunu bloklamaz).
        try { require('./src/identity').noteJoin(player.id, player.auth, player.conn); } catch (e) { }
        // FAZ 4a: S2 oto-kick — noteJoin SONRASI, ayni-auth'ta baska live id varsa YENI GELEN kicklenir.
        // auth=null ise ASLA (korelasyon yok). Admin muafiyeti YOK (uniform). Ban/mute yazimi YOK.
        try {
            const kicked = require('./src/identity').handleDuplicateAuthKick(player, room);
            if (kicked) {
                console.log(`[YedekKick] ${player.name} atildi (auth duplicate, id: ${player.id})`);
                logPlayer('JOIN_REJECT', player);
                return;
            }
        } catch (e) { try { logError('join.yedek-kick', e); } catch (e2) { } }
        console.log(`[Katildi] ${player.name} (ID: ${player.id})`);
        try { metrics.inc('join', { name: player.name }); } catch (e) {  }

        (async () => {
            try {
                const state = getState(player.id);
                const keys = [player.name];
                if (state && state.username) keys.push(state.username);
                const deviceKey = bans.deviceBanKey(player && player.auth);
                if (deviceKey) keys.push(deviceKey);

                try {
                    const mKeys = [];
                    const nk = mutes.nameKey(player && player.name);
                    if (nk) mKeys.push(nk);
                    const dk = mutes.deviceKey(player && player.auth);
                    if (dk && !mKeys.includes(dk)) mKeys.push(dk);
                    const mResults = await Promise.allSettled(
                        mKeys.map(mk => withTimeout(mutes.isMuted(mk), JOIN_CHECK_TIMEOUT_MS, 'mute'))
                    );
                    for (const r of mResults) {
                        if (r.status === 'rejected') {
                            logError('join.mute', r.reason);
                            rejectJoin('Giris kontrolu yapilamadi (mute). Kisa sure sonra tekrar deneyin.');
                            return;
                        }
                        if (r.value) {
                            setState(player.id, { mutedUntil: r.value.until });
                            break;
                        }
                    }
                } catch (e) {
                    logError('join.mute', e);
                    rejectJoin('Giris kontrolu yapilamadi (mute). Kisa sure sonra tekrar deneyin.');
                    return;
                }
                const bResults = await Promise.allSettled(
                    keys.map(k => withTimeout(bans.isBanned(k), JOIN_CHECK_TIMEOUT_MS, 'ban'))
                );
                for (const r of bResults) {
                    if (r.status === 'rejected') {
                        logError('join.ban', r.reason);
                        rejectJoin('Giris kontrolu yapilamadi (ban). Kisa sure sonra tekrar deneyin.');
                        return;
                    }
                    const b = r.value;
                    if (b) {
                        console.log(`[Ban] ${player.name} engellendi (${b.reason})`);
                        try { room.sendAnnouncement(`🚫 Banli oldugunuz icin atildiniz. (sebep: ${b.reason || 'belirtilmedi'})`, player.id, 0xFF5555, 'bold', 2); } catch (e) {  }
                        try { room.kickPlayer(player.id, 'Ban: ' + (b.reason || ''), false); } catch (e) {  }
                        return;
                    }
                }
                const gate = createJoinGate({ getState, ownerRoleFor, getVip: vip.getVip, dbGet, logPlayer, logError });
                const slotOk = await gate.enforce(player, room);
                if (!slotOk.allow) return;
                applyJoinFlow();

                function rejectJoin(reason) {
                    try { room.sendAnnouncement(reason, player.id, 0xFF5555, 'bold', 2); } catch (e) {  }
                    try { room.kickPlayer(player.id, reason, false); } catch (e) {  }
                    logPlayer('JOIN_REJECT', player);
                }
            } catch (e) {
                logError('join.flow', e);
                try { room.kickPlayer(player.id, 'Giris kontrolu basarisiz. Kisa sure sonra tekrar deneyin.', false); } catch (e2) {  }
            }
        })();

        function applyJoinFlow() {
            // match boyunca kalici mevki: geri gelen oyuncu icin aktif spawn uygula
            try {
                if (match.getMatchMode() === 'match' && typeof match.maybeEnforceActiveSpawnForPlayer === 'function') {
                    match.maybeEnforceActiveSpawnForPlayer(player.id);
                }
            } catch (e) { }
            if (match.getMatchMode() === 'dizilim') {
                // NOT: dizilim 45sn acik kalir, otomatik atama yapilmaz;
                // oyuncular manuel disc secer, sure dolunca assignRemaining kalanlari atar.
                return;
            }
            try { match.reapplyRoomSettings(); } catch (e) { console.error('[reapply-on-join]', e.message); }

            Promise.resolve(match.rebalanceTeams()).finally(() => {
                try { match.recount(); } catch (e) { console.error('[auto-team-recount]', e.message); }
            });

            Promise.resolve(onboarding.checkAccountOnJoin(room, player))
                .catch(e => console.error('[onboarding-on-join]', e.message))
                .finally(() => {
                    loadTeamOnJoin();
                    refreshVipOnJoin();
                    // Faz 1: saf kimlik gozlemi — karar yok, UI yok; join gate'i bloklamaz.
                    // Faz 2: skorlama fire-and-forget tetiklenir (throttle'li, join yolunu bloklamaz).
                    // FAZ 4b: warn akisi fire-and-forget (confirmed/>=80 kumede tek seferlik notr uyari).
                    try {
                        const st = getState(player.id);
                        const ident = require('./src/identity');
                        ident.recordSighting({ auth: player.auth, conn: player.conn, dbId: st && st.dbId, nick: player.name, playerId: player.id }).catch(e => logError('identity.sighting', e));
                        try { if (typeof ident.scheduleScoring === 'function') ident.scheduleScoring(); } catch (e2) { }
                        try {
                            if (typeof ident.maybeWarnOnJoin === 'function') {
                                ident.maybeWarnOnJoin({ playerId: player.id, auth: player.auth, conn: player.conn, dbId: st && st.dbId, nick: player.name }, room)
                                    .catch(e => logError('identity.warn', e));
                            }
                        } catch (e2) { }
                    } catch (e) { }
                    try {
                        room.sendAnnouncement(`👋 Hos geldin ${player.name}! (ID: ${player.id})`, player.id, COLORS.SYSTEM, 'bold', 2);
                        room.sendAnnouncement(`📚 Komutlar icin: !yardim`, player.id, COLORS.CYAN, 'bold', 0);
                        room.sendAnnouncement('Admin/owner hesabin varsa: !giris <sifre>', player.id, COLORS.SUCCESS, 'bold', 0);
                    } catch (e) {
                        console.error('[onPlayerJoin sendAnnouncement]', e.message);
                    }
                });
        }

        function loadTeamOnJoin() {
            try {
                const st = getState(player.id);
                if (!(st && st.dbId)) return;
                Promise.resolve(getTeamService().getTeamForUser(st.dbId))
                    .then((m) => {
                        if (!m || !m.name) return;
                        setState(player.id, { teamId: m.teamId, teamTag: m.name });
                    })
                    .catch((e) => logError('join.team-load', e));
            } catch (e) {
                logError('join.team-load', e);
            }
        }

        function refreshVipOnJoin() {
            vip.loadIntoState(player.id, player.name).then((v) => {
                if (!v) return;
                vip.touchLastSeen(player.name);
                const now = Date.now();
                const last = vipWelcomeCooldown.get(player.name);
                if (last && now - last < VIP_WELCOME_COOLDOWN_MS) return;
                vipWelcomeCooldown.set(player.name, now);
                if (vipWelcomeCooldown.size > 500) {
                    for (const [name, at] of vipWelcomeCooldown) {
                        if (now - at >= VIP_WELCOME_COOLDOWN_MS) vipWelcomeCooldown.delete(name);
                    }
                }
                try {
                    room.sendAnnouncement(`👑 VIP ${player.name} aramıza katıldı, hoşgeldin sefalar getirdi!`, null, COLORS.GOLD, 'bold', 2);
                    room.sendAnnouncement('👑 VIP avantajlarin aktif: !vipkomutlar ile gor', player.id, COLORS.GOLD, 'bold', 0);
                } catch (e) {
                    console.error('[vip-welcome]', e && e.message ? e.message : e);
                }
            }).catch((e) => console.error('[vip-on-join]', e && e.message ? e.message : e));
        }
    };

    room.onRoomLink = function(link) {
        const displayPort = Number.isInteger(port) ? port : 3000;
        console.log('=========================================');
        console.log('Sunucu basariyla baslatildi!');
        console.log(`Oda linki: ${link}`);
        console.log(`Admin Paneli: http://localhost:${displayPort}/admin.html`);
        console.log('=========================================');
        logInfo('room', 'Oda hazir. Link: ' + link);
        try { metrics.inc('room.link', { link }); } catch (e) {  }

        try { match.reapplyRoomSettings(); } catch (e) { logError('reapply', e); }
    };
    }).catch((err) => {
        if (err && err.name === 'InvalidRoomTokenError') {
            console.error('Gecersiz Token! Yeni token alin: https://www.haxball.com/headlesstoken');
        } else {
            console.error('HaxballJS Hatasi:', err && err.message ? err.message : err);
            console.error((err && err.stack) || err);
        }
        process.exit(1);
    });
}

boot().catch((err) => {
    console.error('Sunucu baslatma hatasi:', err && err.message ? err.message : err);
    process.exit(1);
});

process.on('uncaughtException', (err) => {
    logError('uncaughtException', err);
    console.error('Yakalanmamis istisna:', err);
});

process.on('unhandledRejection', (reason) => {
    logError('unhandledRejection', reason);
    console.error('Yakalanmamis Promise reddi:', reason);
});

// Graceful shutdown
let _shuttingDown = false;
async function gracefulShutdown(signal) {
    if (_shuttingDown) return;
    _shuttingDown = true;
    try { console.log(`[shutdown] ${signal} alindi, kapatiliyor...`); } catch (e) { }
    try {
        if (activeRoom && typeof activeRoom.close === 'function') {
            try { activeRoom.close(); } catch (e) { }
        }
    } catch (e) { }
    try {
        try {
            const { closeDB } = require('./src/db');
            if (typeof closeDB === 'function') { await closeDB(); }
        } catch (e) { }
    } catch (e) { }
    try { process.exit(0); } catch (e) { }
}
try { process.on('SIGINT', () => gracefulShutdown('SIGINT')); } catch (e) { }
try { process.on('SIGTERM', () => gracefulShutdown('SIGTERM')); } catch (e) { }
