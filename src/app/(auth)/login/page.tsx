import { homeopathyEnabled } from '@/lib/homeopathy-demo';
import Login from './Login';

export const dynamic = 'force-dynamic';

export default function LoginPage() {
  return <Login homeopathy={homeopathyEnabled()} />;
}
