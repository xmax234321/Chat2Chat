import { useNavigate } from 'react-router-dom';
import type { Contact } from '../lib/types';
import { keyExchangeNeedsWarning } from '../lib/key-exchange';

type Props = {
  contact: Contact;
};

/** Persistent banner when encryption key exchange was remote / missing. */
export function RemoteKeyWarningBanner({ contact }: Props) {
  const navigate = useNavigate();
  if (!keyExchangeNeedsWarning(contact.keyExchangeMethod)) return null;

  return (
    <button
      type="button"
      className="remote-key-warning-banner"
      role="status"
      onClick={() => navigate(`/key-exchange/${encodeURIComponent(contact.userId)}`)}
    >
      Обмен ключами шифрования не гарантирован для этого контакта (удалённое добавление). Нажмите, чтобы
      обменять ключи по Bluetooth или QR.
    </button>
  );
}
