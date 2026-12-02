import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { PhoneShell, NavHeader } from '../components/PhoneShell';
import { QrCodeBox } from '../components/QrCodeBox';
import { QrScanner } from '../components/QrScanner';
import { useToast } from '../components/Toast';
import { useApp } from '../store/AppContext';
import { useDeviceLayout } from '../hooks/useDeviceLayout';
import { chatPath } from '../lib/types';
import {
  checkBluetoothSupport,
  createKeyExchangeOffer,
  encodeKeyExchangeQr,
  parseKeyExchangeQr,
  completeQrKeyExchange,
  runNativeBluetoothKeyExchange,
  stopNativeBluetoothKeyExchange,
} from '../lib/key-exchange';

type Mode = 'choose' | 'bt-host' | 'bt-join' | 'qr-show' | 'qr-scan';

export function KeyExchangeScreen() {
  const { contactId: rawId } = useParams();
  const contactId = decodeURIComponent(rawId ?? '');
  const [params] = useSearchParams();
  const initialRemote = params.get('remote') === '1';
  const navigate = useNavigate();
  const layout = useDeviceLayout();
  const { identity, getContact, setContactKeyExchange } = useApp();
  const { show } = useToast();
  const contact = getContact(contactId);
  const [mode, setMode] = useState<Mode>('choose');
  const [busy, setBusy] = useState(false);
  const bt = useMemo(() => checkBluetoothSupport(), []);

  const myOffer = useMemo(() => {
    if (!identity) return null;
    return createKeyExchangeOffer(identity.userId);
  }, [identity?.userId]);

  const qrValue = myOffer ? encodeKeyExchangeQr(myOffer.payload) : '';

  useEffect(() => {
    return () => {
      void stopNativeBluetoothKeyExchange();
    };
  }, []);

  const goChat = () => navigate(chatPath(layout === 'computer', contactId));

  const markRemoteAndChat = () => {
    setContactKeyExchange(contactId, 'remote');
    show('Контакт добавлен удалённо — обмен ключами не гарантирован');
    goChat();
  };

  const onBluetooth = async (role: 'host' | 'join') => {
    if (!identity) return;
    setBusy(true);
    setMode(role === 'host' ? 'bt-host' : 'bt-join');
    try {
      const result = await runNativeBluetoothKeyExchange(identity.userId, role, contactId);
      setContactKeyExchange(result.peerUserId || contactId, 'bluetooth');
      show('Ключи обменяны по Bluetooth');
      goChat();
    } catch (e) {
      show(e instanceof Error ? e.message : 'Bluetooth не удался');
      setMode('choose');
    } finally {
      setBusy(false);
      void stopNativeBluetoothKeyExchange();
    }
  };

  const onQrScanned = async (raw: string) => {
    if (!identity || busy) return;
    const payload = parseKeyExchangeQr(raw);
    if (!payload) {
      show('Это не QR обмена ключами chat2chat');
      return;
    }
    setBusy(true);
    try {
      const result = await completeQrKeyExchange(identity.userId, payload);
      setContactKeyExchange(result.peerUserId, 'qr');
      show('Ключи обменяны по QR');
      goChat();
    } catch (e) {
      show(e instanceof Error ? e.message : 'QR exchange failed');
    } finally {
      setBusy(false);
    }
  };

  if (!contact) {
    return (
      <PhoneShell>
        <NavHeader onBack={() => navigate(-1)} />
        <div className="screen-pad">Контакт не найден</div>
      </PhoneShell>
    );
  }

  return (
    <PhoneShell>
      <NavHeader onBack={() => (mode === 'choose' ? navigate(-1) : setMode('choose'))} />
      <div className="screen-body screen-pad scroll-area">
        <h2 className="title">Обмен ключами</h2>
        <p className="subtitle">
          {contact.alias}: безопасный обмен по Bluetooth рядом. Если Bluetooth недоступен — QR. Удалённое
          добавление оставляет предупреждение в чате.
        </p>

        {mode === 'choose' && (
          <div style={{ marginTop: 24, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <button
              type="button"
              className="btn-primary"
              disabled={busy || !bt.available}
              onClick={() => void onBluetooth('host')}
            >
              Bluetooth — ждать рядом (хост)
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={busy || !bt.available}
              onClick={() => void onBluetooth('join')}
            >
              Bluetooth — найти рядом
            </button>
            {!bt.available && (
              <p className="subtitle" style={{ fontSize: 13 }}>
                {bt.reason ?? 'Bluetooth недоступен — используйте QR.'}
              </p>
            )}
            <button type="button" className="btn-secondary" onClick={() => setMode('qr-show')}>
              Показать QR ключа
            </button>
            <button type="button" className="btn-secondary" onClick={() => setMode('qr-scan')}>
              Сканировать QR ключа
            </button>
            {(initialRemote || contact.keyExchangeMethod === 'remote' || !contact.keyExchangeMethod) && (
              <button type="button" className="btn-ghost" onClick={markRemoteAndChat}>
                Продолжить без обмена (небезопасный remote)
              </button>
            )}
          </div>
        )}

        {(mode === 'bt-host' || mode === 'bt-join') && (
          <div style={{ marginTop: 28 }}>
            <p className="subtitle">
              {mode === 'bt-host'
                ? 'Включите Bluetooth на обоих iPhone. Этот телефон ждёт второй рядом…'
                : 'Ищем второй телефон с chat2chat рядом…'}
            </p>
            <button type="button" className="btn-ghost" style={{ marginTop: 16 }} onClick={() => void stopNativeBluetoothKeyExchange().then(() => setMode('choose'))}>
              Отмена
            </button>
          </div>
        )}

        {mode === 'qr-show' && qrValue && (
          <div style={{ marginTop: 24, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
            <QrCodeBox value={qrValue} size={220} label="Ключ шифрования" expandable expandSize={320} />
            <p className="subtitle" style={{ textAlign: 'center' }}>
              Пусть контакт отсканирует этот QR на экране «Сканировать QR ключа».
            </p>
          </div>
        )}

        {mode === 'qr-scan' && (
          <div style={{ marginTop: 16 }}>
            <QrScanner onScan={(raw) => void onQrScanned(raw)} />
          </div>
        )}
      </div>
    </PhoneShell>
  );
}
