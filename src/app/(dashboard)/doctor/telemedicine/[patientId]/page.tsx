import crypto from 'crypto';
import PrescriptionPad from '@/components/prescription/PrescriptionPad';
import Link from 'next/link';
import { ArrowLeft, Video } from 'lucide-react';
import TelemedicineJitsi from '@/components/telemedicine/TelemedicineJitsi';
import CopyJoinLinkButton from '@/components/telemedicine/CopyJoinLinkButton';

export const metadata = {
  title: 'Telemedicine Console — MedFlow',
  description: 'Integrated Video Consultation with Prescription Pad',
};

interface TelemedicinePageProps {
  params: Promise<{ patientId: string }>;
}

export default async function TelemedicinePage({ params }: TelemedicinePageProps) {
  const { patientId } = await params;
  
  // Deterministic, secure hashed room name to prevent predictable room enumeration
  const secret = process.env.AUTH_SECRET || 'medflow-secret';
  const roomHash = crypto
    .createHash('sha256')
    .update(`telemed-${patientId}-${secret}`)
    .digest('hex')
    .slice(0, 16);
  const roomName = `medflow-${roomHash}`;

  return (
    <div className="flex flex-col h-screen overflow-hidden bg-slate-50">
      {/* Top Navbar */}
      <header className="h-14 border-b border-slate-200 bg-white px-4 flex items-center justify-between shrink-0 z-50">
        <div className="flex items-center gap-4">
          <Link
            href="/doctor"
            className="flex items-center justify-center h-8 w-8 rounded-lg text-slate-500 hover:bg-slate-100 transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div className="flex items-center gap-2">
            <div className="h-8 w-8 rounded-lg bg-indigo-100 flex items-center justify-center">
              <Video className="h-4 w-4 text-indigo-600" />
            </div>
            <div>
              <h1 className="text-sm font-bold text-slate-800">Live Consultation</h1>
              <p className="text-[10px] text-slate-500 font-medium">Session is encrypted</p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <CopyJoinLinkButton />
        </div>
      </header>

      {/* Main Content Split View */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left Column: Video Container (40%) */}
        <div className="w-[40%] h-full border-r border-slate-200 bg-black hidden lg:flex flex-col relative shrink-0">
          <TelemedicineJitsi roomName={roomName} />
        </div>

        {/* Right Column: Prescription Pad (60%) */}
        <div className="flex-1 h-full overflow-y-auto relative">
          <PrescriptionPad patientId={patientId} />
        </div>
      </div>
    </div>
  );
}
