'use client';

import { announceCheckIn } from '@/lib/check-in-events';

import { useState, useMemo, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ClipboardList,
  UserPlus,
  Search,
  CheckCircle2,
  Clock,
  Printer,
  Smartphone,
  Check,
  Building,
  Calendar,
  Sparkles,
  ChevronRight,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { patientAge } from '@/lib/patient-age';
import PatientAccessIssuer from '@/components/shared/PatientAccessIssuer';

interface QueueItem {
  id: string;
  tokenNumber: number;
  patientName: string;
  phone: string;
  age: number;
  gender: string;
  assignedDoctor: string;
  timeSlot: string;
  status: 'WAITING' | 'IN_PROGRESS' | 'COMPLETED' | 'SKIPPED';
  checkedInTime: string;
}

export default function ReceptionistQueue() {
  const [queue, setQueue] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState<string>('ALL');

  // Form states
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [age, setAge] = useState('');
  const [gender, setGender] = useState('Male');
  const [assignedDoctorId, setAssignedDoctorId] = useState('');
  const [timeSlot, setTimeSlot] = useState('10:00 - 10:15');

  // Modal printed slip states
  const [printedSlipItem, setPrintedSlipItem] = useState<any | null>(null);


  const [doctorsList, setDoctorsList] = useState<any[]>([]);
  const [loadingDoctors, setLoadingDoctors] = useState(true);
  const [isRegistering, setIsRegistering] = useState(false);
  const [isLoadingQueue, setIsLoadingQueue] = useState(true);

  // Fetch doctors list on mount
  useEffect(() => {
    const fetchDoctors = async () => {
      try {
        const res = await fetch('/api/doctors');
        if (res.ok) {
          const data = await res.json();
          setDoctorsList(data.doctors);
          if (data.doctors.length > 0) {
            setAssignedDoctorId(data.doctors[0].doctorProfile?.id || '');
          }
        }
      } catch (err) {
        console.error('Failed to load doctors:', err);
      } finally {
        setLoadingDoctors(false);
      }
    };
    fetchDoctors();
  }, []);

  const fetchQueue = async () => {
    try {
      const res = await fetch('/api/queue');
      if (res.ok) {
        const data = await res.json();
        // Map queue tokens from database to matching UI format
        const mapped = data.tokens.map((token: any) => ({
          id: token.id,
          tokenNumber: token.tokenNumber,
          patientName: `${token.patient.firstName} ${token.patient.lastName}`,
          phone: token.patient.phone,
          age: patientAge(token.patient.dateOfBirth),
          gender: token.patient.gender || 'Not recorded',
          assignedDoctor: `Dr. ${token.doctor.user.firstName} ${token.doctor.user.lastName}`,
          timeSlot: token.appointment.timeSlot,
          status: token.status,
          checkedInTime: new Date(token.createdAt).toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          }),
        }));
        setQueue(mapped);
      }
    } catch (err) {
      console.error('Failed to fetch queue:', err);
    } finally {
      setIsLoadingQueue(false);
    }
  };

  useEffect(() => {
    fetchQueue();
    // Poll queue every 10 seconds for real-time sync
    const interval = setInterval(fetchQueue, 10000);
    return () => clearInterval(interval);
  }, []);

  const activeDoctorName = useMemo(() => {
    const doc = doctorsList.find((d) => d.doctorProfile?.id === assignedDoctorId);
    return doc ? `Dr. ${doc.firstName} ${doc.lastName}` : 'Select a doctor';
  }, [doctorsList, assignedDoctorId]);

  const activeDoctorFee = useMemo(() => Number(doctorsList.find(d => d.doctorProfile?.id === assignedDoctorId)?.consultationFee || 0), [doctorsList, assignedDoctorId]);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firstName || !lastName || !phone || !age) return;

    try {
      setIsRegistering(true);
      const dateOfBirth = age;

      let patientId = '';
      let patientData = null;

      // 1. Create Patient or get existing
      const res = await fetch('/api/patients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstName,
          lastName,
          phone,
          dateOfBirth,
          gender,
        }),
      });

      const data = await res.json();
      if (res.status === 201) {
        patientId = data.patient.id;
        patientData = data.patient;
      } else if (res.status === 409) {
        patientId = data.existingPatient.id;
        patientData = data.existingPatient;
      } else {
        alert(data.error || 'Failed to register patient');
        setIsRegistering(false);
        return;
      }

      // 2. Create Appointment and Queue Token (the endpoint POST /api/appointments creates both!)
      const apptRes = await fetch('/api/appointments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: new Date().toISOString().split('T')[0], // today
          timeSlot,
          patientId,
          doctorId: assignedDoctorId,
          type: 'CONSULTATION',
        }),
      });

      const apptData = await apptRes.json();
      if (!apptRes.ok) {
        alert(apptData.error || 'Failed to create appointment');
        setIsRegistering(false);
        return;
      }

      // 3. Refresh Queue
      await fetchQueue();

      const checkedInTime = new Date(apptData.queueToken.createdAt).toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });

      // Set printed slip item
      const newQueueTokenItem = {
        id: apptData.queueToken.id,
        tokenNumber: apptData.queueToken.tokenNumber,
        patientName: `${patientData.firstName} ${patientData.lastName}`,
        phone: patientData.phone,
        age: patientAge(age),
        gender,
        assignedDoctor: activeDoctorName,
        timeSlot,
        status: apptData.queueToken.status,
        checkedInTime,
      };

      setPrintedSlipItem(newQueueTokenItem);


      announceCheckIn();

      // Clear Form
      setFirstName('');
      setLastName('');
      setPhone('');
      setAge('');
    } catch (err) {
      console.error(err);
      alert('Failed to register check-in.');
    } finally {
      setIsRegistering(false);
    }
  };

  const handleUpdateStatus = async (id: string, newStatus: string) => {
    try {
      const res = await fetch(`/api/queue/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      });
      if (res.ok) {
        await fetchQueue();
      } else {
        const data = await res.json();
        alert(data.error || 'Failed to update queue token');
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleRemove = async (id: string) => {
    try {
      const res = await fetch(`/api/queue/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'CANCELLED' }),
      });
      if (res.ok) {
        await fetchQueue();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleResetData = async () => {
    await fetchQueue();
  };

  const filteredQueue = useMemo(() => {
    return queue.filter((item) => {
      const matchesSearch =
        item.patientName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.phone.includes(searchQuery) ||
        item.tokenNumber.toString() === searchQuery;
      const matchesFilter = filterStatus === 'ALL' || item.status === filterStatus;
      return matchesSearch && matchesFilter;
    });
  }, [queue, searchQuery, filterStatus]);

  const waitingCount = queue.filter((q) => q.status === 'WAITING').length;
  const inProgressCount = queue.filter((q) => q.status === 'IN_PROGRESS').length;

  return (
    <div className="space-y-6">
      <PatientAccessIssuer />
      {/* Overview Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-soft flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Queue Total</p>
            <p className="text-3xl font-extrabold text-slate-800 mt-1">{queue.length}</p>
          </div>
          <div className="h-10 w-10 rounded-xl bg-blue-50 flex items-center justify-center text-blue-600">
            <ClipboardList className="h-5 w-5" />
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-soft flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Patients Waiting</p>
            <p className="text-3xl font-extrabold text-amber-600 mt-1">{waitingCount}</p>
          </div>
          <div className="h-10 w-10 rounded-xl bg-amber-50 flex items-center justify-center text-amber-600">
            <Clock className="h-5 w-5" />
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-soft flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Active Consultations</p>
            <p className="text-3xl font-extrabold text-emerald-600 mt-1">{inProgressCount}</p>
          </div>
          <div className="h-10 w-10 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-600">
            <CheckCircle2 className="h-5 w-5" />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left Side: Check-in Queue List (7 cols) */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 shadow-soft overflow-hidden flex flex-col justify-between">
          <div>
            {/* Header / Filter Toolbar */}
            <div className="p-5 border-b border-slate-100 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-800 font-display flex items-center gap-2">
                  <ClipboardList className="h-5 w-5 text-blue-600" />
                  Today&apos;s Patient Queue
                </h3>
                <button
                  onClick={handleResetData}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                  title="Reset Mock Data"
                >
                  <RefreshCw className="h-4 w-4" />
                </button>
              </div>

              <div className="flex flex-col sm:flex-row items-center gap-2.5">
                <div className="relative flex-1 w-full">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search by token, name, or phone..."
                    className="w-full h-9 pl-9 pr-4 rounded-xl border border-slate-200 text-xs outline-none transition-all placeholder:text-slate-300 focus:border-blue-400"
                  />
                </div>
                <div className="flex gap-1.5 w-full sm:w-auto overflow-x-auto no-scrollbar">
                  {['ALL', 'WAITING', 'IN_PROGRESS', 'COMPLETED'].map((st) => (
                    <button
                      key={st}
                      onClick={() => setFilterStatus(st)}
                      className={cn(
                        'px-2.5 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider shrink-0 transition-all',
                        filterStatus === st
                          ? 'bg-blue-600 text-white shadow-sm shadow-blue-100'
                          : 'bg-slate-50 text-slate-500 hover:bg-slate-100'
                      )}
                    >
                      {st === 'ALL' ? 'All' : st.replace('_', ' ')}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* List */}
            <div className="divide-y divide-slate-50 overflow-y-auto max-h-[480px]">
              {filteredQueue.map((item) => (
                <div
                  key={item.id}
                  className="px-5 py-4 flex items-center justify-between hover:bg-slate-50/50 transition-colors group"
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <div
                      className={cn(
                        'h-10 w-10 rounded-xl font-black text-sm flex items-center justify-center shrink-0 shadow-sm',
                        item.status === 'COMPLETED' && 'bg-emerald-50 text-emerald-700',
                        item.status === 'IN_PROGRESS' && 'bg-blue-50 text-blue-700',
                        item.status === 'WAITING' && 'bg-amber-50 text-amber-700',
                        item.status === 'SKIPPED' && 'bg-slate-50 text-slate-400'
                      )}
                    >
                      #{item.tokenNumber}
                    </div>

                    <div className="min-w-0">
                      <p className="font-semibold text-slate-800 text-sm truncate">
                        {item.patientName}
                      </p>
                      <p className="text-[11px] text-slate-400 truncate mt-0.5">
                        {item.age}y / {item.gender} · {item.assignedDoctor} · {item.timeSlot}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {/* Status selection */}
                    <select
                      value={item.status}
                      onChange={(e) =>
                        handleUpdateStatus(item.id, e.target.value as QueueItem['status'])
                      }
                      className={cn(
                        'rounded-lg px-2 py-1 text-[10px] font-bold tracking-wider uppercase outline-none border border-transparent shadow-sm cursor-pointer',
                        item.status === 'COMPLETED' && 'bg-emerald-50 text-emerald-700 border-emerald-100',
                        item.status === 'IN_PROGRESS' && 'bg-blue-50 text-blue-700 border-blue-100',
                        item.status === 'WAITING' && 'bg-amber-50 text-amber-700 border-amber-100',
                        item.status === 'SKIPPED' && 'bg-slate-50 text-slate-400 border-slate-100'
                      )}
                    >
                      <option value="WAITING">Waiting</option>
                      <option value="IN_PROGRESS">Active</option>
                      <option value="COMPLETED">Completed</option>
                      <option value="SKIPPED">Skipped</option>
                    </select>

                    <button
                      onClick={() => setPrintedSlipItem(item)}
                      className="p-1.5 rounded-lg text-slate-300 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                      title="Print Token Slip"
                    >
                      <Printer className="h-4 w-4" />
                    </button>

                    <button
                      onClick={() => handleRemove(item.id)}
                      className="p-1.5 rounded-lg text-slate-300 hover:text-red-500 hover:bg-red-50 transition-colors opacity-0 group-hover:opacity-100 duration-150"
                      title="Remove Token"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}

              {filteredQueue.length === 0 && (
                <div className="py-16 text-center text-slate-400">
                  <ClipboardList className="h-10 w-10 mx-auto mb-2 text-slate-200" />
                  <p className="text-sm font-semibold">No active queue tokens</p>
                  <p className="text-xs">All caught up or try updating search/filters</p>
                </div>
              )}
            </div>
          </div>

          <div className="px-5 py-4 bg-slate-50/50 border-t border-slate-100 text-xs text-slate-400">
            Click select status to advance wait stages or call next tokens.
          </div>
        </div>

        {/* Right Side: Check-in & Registration Form (5 cols) */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-6 shadow-soft flex flex-col justify-between">
          <div className="space-y-5">
            <div>
              <h3 className="text-base font-bold text-slate-800 font-display flex items-center gap-1.5">
                <UserPlus className="h-5 w-5 text-blue-500" />
                Register Walk-in Check-in
              </h3>
              <p className="text-xs text-slate-400 mt-1">
                Collect demographic details and generate an instant consultation slot token.
              </p>
            </div>

            <form onSubmit={handleRegister} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">
                    First Name
                  </label>
                  <input
                    type="text"
                    required
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    placeholder="e.g. Anand"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs outline-none transition-all placeholder:text-slate-300 focus:border-blue-400 focus:ring-2 focus:ring-blue-50"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">
                    Last Name
                  </label>
                  <input
                    type="text"
                    required
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    placeholder="e.g. Verma"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs outline-none transition-all placeholder:text-slate-300 focus:border-blue-400 focus:ring-2 focus:ring-blue-50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">
                    Phone number
                  </label>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98..."
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs outline-none transition-all placeholder:text-slate-300 focus:border-blue-400 focus:ring-2 focus:ring-blue-50"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">
                    Date of birth
                  </label>
                  <input
                    type="date"
                    required
                    max={new Date().toISOString().slice(0, 10)}
                    value={age}
                    onChange={(e) => setAge(e.target.value)}
                    placeholder="35"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs outline-none transition-all placeholder:text-slate-300 focus:border-blue-400 focus:ring-2 focus:ring-blue-50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">
                    Gender
                  </label>
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs outline-none bg-white focus:border-blue-400"
                  >
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">
                    Time Slot
                  </label>
                  <select
                    value={timeSlot}
                    onChange={(e) => setTimeSlot(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs outline-none bg-white focus:border-blue-400"
                  >
                    <option value="10:00 - 10:15">10:00 - 10:15</option>
                    <option value="10:15 - 10:30">10:15 - 10:30</option>
                    <option value="10:30 - 10:45">10:30 - 10:45</option>
                    <option value="10:45 - 11:00">10:45 - 11:00</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">
                  Assigned Doctor
                </label>
                <select
                  value={assignedDoctorId}
                  onChange={(e) => setAssignedDoctorId(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs outline-none bg-white focus:border-blue-400"
                >
                  {doctorsList.map((dr) => (
                    <option key={dr.doctorProfile?.id} value={dr.doctorProfile?.id}>
                      Dr. {dr.firstName} {dr.lastName} ({dr.doctorProfile?.specialization || 'General Doctor'})
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-slate-400 mt-1 flex items-center justify-between">
                  <span>Consultation Fee: ₹{activeDoctorFee}</span>
                  <span className="text-teal-600 font-semibold uppercase tracking-wider">Multi-tenant default</span>
                </p>
              </div>

              <button
                type="submit"
                className="w-full h-10 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs shadow-md shadow-blue-100 transition-all flex items-center justify-center gap-1.5 active:scale-[0.98] mt-2"
              >
                Register & Issue Token
                <ChevronRight className="h-4 w-4" />
              </button>
            </form>
          </div>

          <div className="pt-4 mt-6 border-t border-slate-100 text-center text-[10px] text-slate-400">
            Registered patients are added directly to the active Doctor Queue.
          </div>
        </div>
      </div>

      {/* Printed Token Slip Modal */}
      <AnimatePresence>
        {printedSlipItem && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm px-4"
            onClick={() => setPrintedSlipItem(null)}
          >
            <motion.div
              initial={{ scale: 0.95, y: 15 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 15 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white max-w-sm w-full rounded-2xl p-6 shadow-2xl relative border border-slate-100"
            >
              {/* Slip Body */}
              <div className="border-2 border-dashed border-slate-200 rounded-xl p-5 text-center bg-slate-50/50 space-y-4">
                <div className="flex flex-col items-center gap-1.5 border-b border-dashed border-slate-200 pb-3">
                  <div className="h-8 w-8 rounded-lg bg-blue-600 flex items-center justify-center text-white">
                    <Building className="h-4.5 w-4.5" />
                  </div>
                  <h4 className="font-extrabold text-sm text-slate-800 tracking-tight font-display">
                    MedFlow Polyclinics
                  </h4>
                  <p className="text-[10px] text-slate-400 leading-none">
                    Sector 62, Noida, India · Tel: 0120-4321
                  </p>
                </div>

                <div className="py-2">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block">
                    Check-in Token
                  </span>
                  <span className="text-5xl font-black bg-gradient-to-tr from-blue-600 to-teal-500 bg-clip-text text-transparent block mt-1 font-display">
                    #{printedSlipItem.tokenNumber}
                  </span>
                </div>

                <div className="space-y-1.5 text-xs border-y border-dashed border-slate-200 py-3 text-left">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Patient:</span>
                    <span className="font-semibold text-slate-700">{printedSlipItem.patientName}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Doctor:</span>
                    <span className="font-semibold text-slate-700">{printedSlipItem.assignedDoctor}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Scheduled:</span>
                    <span className="font-semibold text-slate-700">{printedSlipItem.timeSlot}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Checked In:</span>
                    <span className="font-semibold text-slate-700">{printedSlipItem.checkedInTime}</span>
                  </div>
                </div>

                <div className="text-[10px] text-slate-400 flex items-center justify-center gap-1">
                  <Clock className="h-3 w-3 text-amber-500 animate-spin" />
                  Est. Wait Time: <span className="font-bold text-slate-600">~15 minutes</span>
                </div>
              </div>

              {/* Action buttons */}
              <div className="mt-5 grid grid-cols-2 gap-3">
                <button
                  onClick={() => window.print()}
                  className="h-9 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600 text-xs font-semibold flex items-center justify-center gap-1.5 transition-all"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Print Token
                </button>
                <p className="text-sm text-slate-600">Share records using the verified patient access code above. No WhatsApp message has been sent.</p>
              </div>

              <div className="mt-4 text-center">
                <button
                  onClick={() => setPrintedSlipItem(null)}
                  className="text-[10px] font-semibold text-slate-400 hover:text-slate-600 transition-colors uppercase tracking-wider"
                >
                  Dismiss
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
