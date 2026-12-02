import { useNavigate } from 'react-router-dom';
import { contactDeepLink } from '@chat2chat/crypto/browser';
import { OnboardingLayout } from '../components/OnboardingLayout';
import { PhoneShell } from '../components/PhoneShell';
import { QrCodeBox, contactQrValue } from '../components/QrCodeBox';
import { useToast } from '../components/Toast';
import { useApp } from '../store/AppContext';
import { useDeviceLayout } from '../hooks/useDeviceLayout';
import { homePathForDevice } from '../lib/types';
import { loadUserProfile } from '../lib/user-profile';

export function IdentityScreen() {
  const navigate = useNavigate();
  const layout = useDeviceLayout();
  const { identity, copyToClipboard, finishOnboarding } = useApp();
  const { show } = useToast();
  const displayName = loadUserProfile().displayName.trim();

  if (!identity) {
    const loading = <div style={{ color: 'var(--text-secondary)' }}>Loading…</div>;
    if (layout === 'computer') return loading;
    return (
      <PhoneShell>
        <div className="screen-body screen-pad">{loading}</div>
      </PhoneShell>
    );
  }

  const finish = () => {
    finishOnboarding();
    navigate(homePathForDevice(layout));
  };

  const body = (
    <>
      <h2 className={layout === 'computer' ? 'auth-title' : 'title'}>
        {displayName ? `${displayName}, ваш ID` : 'Ваш идентификатор'}
      </h2>
      <p className={layout === 'computer' ? 'auth-subtitle' : 'subtitle'}>
        Это ваш публичный адрес chat2chat. Поделитесь QR или ID, чтобы вас добавили. Ключи шифрования лучше
        обменивать по Bluetooth рядом.
      </p>
      <div style={{ display: 'flex', justifyContent: 'center', margin: '24px 0 20px' }}>
        <QrCodeBox value={contactQrValue(identity.userId)} size={200} label="Your Chat2Chat ID" expandable expandSize={320} />
      </div>
      <div className="label-caps" style={{ marginBottom: 8 }}>
        Your ID
      </div>
      <div className="mono-box" style={{ fontSize: 10, lineHeight: 1.7 }}>
        {identity.userId}
      </div>
      <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => {
            void copyToClipboard(identity.userId).then(() => show('Скопировано'));
          }}
        >
          Copy
        </button>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => {
            void copyToClipboard(contactDeepLink(identity.userId)).then(() => show('Ссылка скопирована'));
          }}
        >
          Share
        </button>
      </div>
    </>
  );

  const wrapped = (
    <OnboardingLayout
      step="ШАГ 2 / 2"
      backTo="/onboarding/name"
      footer={
        <>
          <button type="button" className="btn-primary" onClick={finish}>
            Начать переписку
          </button>
          <button
            type="button"
            className="btn-ghost"
            style={{ marginTop: 12 }}
            onClick={() => navigate('/onboarding/seed')}
          >
            Сохранить фразу восстановления
          </button>
        </>
      }
    >
      {body}
    </OnboardingLayout>
  );

  if (layout === 'computer') return wrapped;
  return <PhoneShell>{wrapped}</PhoneShell>;
}
