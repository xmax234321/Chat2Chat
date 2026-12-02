import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { OnboardingLayout } from '../components/OnboardingLayout';
import { PhoneShell } from '../components/PhoneShell';
import { Chat2ChatWordmark } from '../components/brand/Chat2ChatWordmark';
import { useApp } from '../store/AppContext';
import { useDeviceLayout } from '../hooks/useDeviceLayout';
import { saveUserProfile } from '../lib/user-profile';

export function CreateNameScreen() {
  const navigate = useNavigate();
  const layout = useDeviceLayout();
  const { identity } = useApp();
  const [name, setName] = useState('');

  const continueNext = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    saveUserProfile({ displayName: trimmed });
    navigate('/onboarding/identity');
  };

  if (!identity) {
    const loading = <div style={{ color: 'var(--text-secondary)' }}>Создаём идентификатор…</div>;
    if (layout === 'computer') return loading;
    return (
      <PhoneShell>
        <div className="screen-body screen-pad">{loading}</div>
      </PhoneShell>
    );
  }

  const body = (
    <>
      <Chat2ChatWordmark className="auth-welcome-title onboarding-brand" size="md" />
      <h2 className={layout === 'computer' ? 'auth-title' : 'title'} style={{ marginTop: 20 }}>
        Как вас зовут?
      </h2>
      <p className={layout === 'computer' ? 'auth-subtitle' : 'subtitle'}>
        Только имя — без телефона и почты. Мы создадим уникальный ID для chat2chat.
      </p>
      <div className="label-caps" style={{ marginTop: 28, marginBottom: 8 }}>
        Отображаемое имя
      </div>
      <input
        className="input-field"
        placeholder="Имя"
        value={name}
        onChange={(e) => setName(e.target.value)}
        autoCapitalize="words"
        autoCorrect="off"
        autoFocus
        enterKeyHint="done"
        onKeyDown={(e) => {
          if (e.key === 'Enter') continueNext();
        }}
      />
    </>
  );

  const wrapped = (
    <OnboardingLayout
      step="ШАГ 1 / 2"
      backTo="/"
      footer={
        <button type="button" className="btn-primary" disabled={!name.trim()} onClick={continueNext}>
          Продолжить
        </button>
      }
    >
      {body}
    </OnboardingLayout>
  );

  if (layout === 'computer') return wrapped;
  return <PhoneShell>{wrapped}</PhoneShell>;
}
