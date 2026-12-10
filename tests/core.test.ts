import test from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '@prisma/client';
import { NextRequest } from 'next/server';
import { patientAge } from '../src/lib/patient-age';
import { isDisposableDatabase } from '../src/lib/demo-database';
import { canAccess, pageForRole } from '../src/lib/access-policy';
import { amount, positiveInteger } from '../src/lib/api-error';
import { newToken, hashToken, validToken } from '../src/lib/patient-access';
import { recordPayment } from '../src/lib/billing';
import { dispensePrescription } from '../src/lib/dispensing';
import { validatePrescriptionItems } from '../src/lib/prescription-validation';
import { GET as patientRecords, POST as patientSignIn } from '../src/app/api/patient-portal/route';
import { generateFallbackSOAP } from '../src/lib/ai/fallback-knowledge';
import { readLimitedBody, readLimitedBytes, parseObject } from '../src/lib/request-body';
import { validateNewPassword } from '../src/lib/password';
import { assertProductionSecret } from '../src/lib/auth-secret';
import { generateMARSchedule } from '../src/lib/medication-schedule';
import { applyDraft, consultationOnly, defaultReview, labelSpeakerTrack, quotedText, snapshot } from '../src/lib/homeopathy-transcript';
import { demoExampleFor } from '../src/lib/homeopathy-example';
import { demoClinic, demoDoctor, isHomeopathyDoctor } from '../src/lib/homeopathy-demo';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('Homeopathy access requires the designated doctor, demo clinic and disposable database', () => {
  const oldFlag = process.env.HOMEOPATHY_DEMO_ENABLED;
  const oldUrl = process.env.DATABASE_URL;
  const doctor = { id: demoDoctor, clinicId: demoClinic, role: 'DOCTOR', doctorProfileId: demoDoctor };
  try {
    process.env.DATABASE_URL = 'postgresql://localhost/calmed_test';
    process.env.HOMEOPATHY_DEMO_ENABLED = 'true';
    assert.equal(isHomeopathyDoctor(doctor), true);
    assert.equal(isHomeopathyDoctor({ ...doctor, role: 'RECEPTIONIST' }), false);
    assert.equal(isHomeopathyDoctor({ ...doctor, clinicId: 'another' }), false);
    assert.equal(isHomeopathyDoctor({ ...doctor, id: 'another' }), false);
    process.env.DATABASE_URL = 'postgresql://localhost/production';
    assert.equal(isHomeopathyDoctor(doctor), false);
    process.env.DATABASE_URL = 'postgresql://localhost/calmed_test';
    process.env.HOMEOPATHY_DEMO_ENABLED = 'false';
    assert.equal(isHomeopathyDoctor(doctor), false);
  } finally {
    if (oldFlag === undefined) delete process.env.HOMEOPATHY_DEMO_ENABLED;
    else process.env.HOMEOPATHY_DEMO_ENABLED = oldFlag;
    if (oldUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldUrl;
  }
});

test('Homeopathy drafts select passages without changing transcript words', () => {
  const lines = snapshot([
    { speaker: -2, start: '0:00:00', end: '0:00:02', text: null },
    { speaker: 1, start: '0:00:02.250', end: '0:00:04', text: 'How did you sleep?' },
    { speaker: 2, start: '0:00:04', end: '0:00:09', text: 'नहीं, I did not sleep.' },
  ]);
  const review = defaultReview(lines);
  const draft = applyDraft(review, { passages: [{ id: 2, section: 3, text: 'Made up' }, { id: 1, section: 3 }] });
  assert.equal(lines[0].start, 2.25);
  assert.equal(draft[0].section, 3);
  assert.equal(quotedText(lines[1], draft[1]), 'नहीं, I did not sleep.');
  assert.equal(quotedText(lines[1], { ...draft[1], correction: 'नहीं, I did not sleep well.' }), 'नहीं, I did not sleep well.');
  assert.throws(() => applyDraft(review, { passages: [{ id: 1, section: null }] }), /Incomplete/);
  assert.throws(() => applyDraft(review, { passages: [{ id: 1, section: null }, { id: 3, section: 3 }] }), /Unknown/);
});

test('voice samples name distinct acoustic tracks independently of pauses and turn order', () => {
  const lines = [
    { id: 1, speaker: 7, start: 0, end: 4, text: 'Patient voice sample' },
    { id: 2, speaker: 2, start: 4, end: 8, text: 'Doctor voice sample' },
    { id: 3, speaker: 7, start: 8, end: 12, text: 'Patient answers in English' },
    { id: 4, speaker: 7, start: 12, end: 16, text: 'फिर हिंदी में, same voice' },
    { id: 5, speaker: -1, start: 16, end: 17, text: 'Unclear overlap' },
    { id: 6, speaker: 2, start: 17, end: 19, text: 'Follow-up question' },
  ];
  const samples = [
    { role: 'Patient', start: 0, end: 4 },
    { role: 'Doctor', start: 4, end: 8 },
  ] as const;
  const review = defaultReview(lines, [...samples]);
  assert.deepEqual(review.map(({ speaker }) => speaker), ['Patient', 'Doctor', 'Patient', 'Patient', 'Unconfirmed', 'Doctor']);
  assert.deepEqual(review.slice(0, 2).map(({ section }) => section), [null, null]);
  assert.ok(review.slice(2).every(({ section }) => section !== null));
  assert.equal(defaultReview(lines.map((line) => ({ ...line, speaker: 7 })), [...samples])[2].speaker, 'Unconfirmed');
  assert.ok(defaultReview(lines, [samples[0]]).every(({ speaker }) => speaker === 'Unconfirmed'));
  assert.ok(defaultReview(lines, [samples[0], { role: 'Doctor', start: 30, end: 34 }]).every(({ speaker }) => speaker === 'Unconfirmed'));
  const moved = labelSpeakerTrack(review, lines, 2, 'Patient');
  assert.equal(moved[0].speaker, 'Unconfirmed');
  assert.equal(moved[1].speaker, 'Patient');
  assert.equal(moved[4].speaker, 'Unconfirmed');
});

test('each Homeopathy patient has a distinct example with matching WAV and text', () => {
  const examples = [1, 2, 3].map((id) => demoExampleFor(`jeevandeep-demo-patient-${id}`)!);
  assert.equal(new Set(examples.map(({ file }) => file)).size, 3);
  assert.equal(new Set(examples.map(({ transcript }) => transcript.at(-1)?.text)).size, 3);
  for (const { file, transcript } of examples) {
    const wav = readFileSync(`fixtures/${file}`);
    assert.equal(wav.readUInt32LE(4) + 8, wav.length);
    assert.ok((transcript.at(-1)?.end ?? Infinity) <= (wav.length - 44) / 32000);
  }
  assert.equal(demoExampleFor('__proto__'), null);
});

test('voice setup retains speaker identities while removing setup words from the consultation', () => {
  const lines = [
    { id: 1, start: 0, end: 4, speaker: 7, text: 'Doctor voice sample' },
    { id: 2, start: 4, end: 8, speaker: 2, text: 'Patient voice sample' },
    { id: 3, start: 8, end: 9, speaker: 2, text: 'setup trailing words' },
    { id: 4, start: 10, end: 13, speaker: 7, text: 'How are you feeling?' },
    { id: 5, start: 13, end: 17, speaker: 2, text: 'I feel tired today.' },
  ];
  const result = consultationOnly(lines, [{ role: 'Doctor', start: 0, end: 4 }, { role: 'Patient', start: 4, end: 8 }], 10);
  assert.deepEqual(result.transcript.map(({ text }) => text), ['How are you feeling?', 'I feel tired today.']);
  assert.deepEqual(result.transcript.map(({ start }) => start), [0, 3]);
  assert.deepEqual(result.review.map(({ speaker }) => speaker), ['Doctor', 'Patient']);
  assert.deepEqual(result.transcript.map(({ id }) => id), [1, 2]);
});

test('verified acoustic roles do not depend on recognizing the setup words', () => {
  const lines = [
    { id: 1, start: 12, end: 15, speaker: 1, text: 'How are you feeling?' },
    { id: 2, start: 15, end: 19, speaker: 2, text: 'I do not feel dizzy.' },
    { id: 3, start: 19, end: 21, speaker: -1, text: 'Unclear words' },
  ];
  const result = consultationOnly(lines, [], 12, true);
  assert.deepEqual(result.review.map(({ speaker }) => speaker), ['Doctor', 'Patient', 'Unconfirmed']);
  assert.deepEqual(consultationOnly(lines, [], 12).review.map(({ speaker }) => speaker), ['Unconfirmed', 'Unconfirmed', 'Unconfirmed']);
});

test('uncertain recognized wording stays flagged through snapshot and case-history grouping', () => {
  const lines = snapshot([{ speaker: 1, start: 3, end: 5, text: 'No pain.', requiresReview: true }]);
  assert.equal(lines[0].requiresReview, true);
  const saved = consultationOnly(lines, [], 3, true);
  assert.equal(saved.transcript[0].requiresReview, true);
  assert.equal(saved.review[0].textConfirmed, false);
  const draft = applyDraft([{ ...saved.review[0], textConfirmed: true }], { passages: [{ id: 1, section: 0 }] });
  assert.equal(draft[0].textConfirmed, true);
});

test('microphone worklet preserves duration, applies input boost and reports clipping', () => {
  for (const [inputRate, gain] of [[16000, 2], [44100, 1], [48000, 4]]) {
    const events: unknown[] = [];
    class Processor {
      port: { postMessage: (value: unknown) => void; onmessage: (event: { data: string }) => void } = {
        postMessage: (value) => { events.push(value); }, onmessage: () => {},
      };
    }
    let Capture: (new (options: { processorOptions: { gain: number } }) => Processor & { process: (inputs: Float32Array[][]) => void }) | undefined;
    runInNewContext(readFileSync('public/homeopathy-audio.js', 'utf8'), {
      Int16Array, AudioWorkletProcessor: Processor, sampleRate: inputRate,
      registerProcessor: (_name: string, implementation: typeof Capture) => { Capture = implementation; },
    });
    const capture = new Capture!({ processorOptions: { gain } });
    const push = (samples: number) => {
      for (let offset = 0; offset < samples; offset += 128) {
        capture.process([[new Float32Array(Math.min(128, samples - offset)).fill(0.4)]]);
      }
    };
    capture.port.onmessage({ data: 'resume' });
    push(inputRate + 47);
    capture.port.onmessage({ data: 'pause' });
    push(inputRate * 3);
    capture.port.onmessage({ data: 'resume' });
    push(inputRate - 47);
    capture.port.onmessage({ data: 'finish' });
    const frames = events.filter((value) => value instanceof ArrayBuffer);
    assert.equal(frames.reduce((sum, chunk) => sum + chunk.byteLength, 0), 64000);
    const expected = Math.round(Math.min(0.4 * gain, 1) * 32767);
    for (const frame of frames) assert.ok(new Int16Array(frame).every((sample) => sample === expected));
    assert.ok(events.some((value) => typeof value === 'number' && Math.abs(value - 0.4 * gain) < 0.00001));
    assert.equal(events.at(-1), 'finish');
  }
});

test('mixed or unheard voice samples cannot claim another speaker', () => {
  const lines = snapshot([
    { speaker: 1, start: 0, end: 2, text: 'First voice' },
    { speaker: 2, start: 2, end: 4, text: 'Other voice in the sample' },
    { speaker: -1, start: 4, end: 8, text: 'Unassigned speech' },
    { speaker: 1, start: 8, end: 12, text: 'Follow-up' },
  ]);
  const review = defaultReview(lines, [{ role: 'Doctor', start: 0, end: 4 }, { role: 'Patient', start: 4, end: 8 }]);
  assert.ok(review.every(({ speaker }) => speaker === 'Unconfirmed'));
});

test('body limits count streamed bytes without trusting content-length', async () => {
  const bytes = new TextEncoder().encode('éé');
  const stream = () => new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes); controller.close(); } });
  await assert.rejects(readLimitedBody(stream(), 3), /too large/);
  assert.equal(await readLimitedBody(stream(), 4), 'éé');
  const binary = new Uint8Array([0, 255, 128, 1]);
  assert.deepEqual(await readLimitedBytes(new ReadableStream({ start(controller) { controller.enqueue(binary); controller.close(); } }), 4), binary);
  for (const raw of ['null', '[]', '42', '"text"']) assert.throws(() => parseObject(raw), /JSON object/);
  assert.deepEqual(parseObject('{"ok":true}'), { ok: true });
});

test('passwords cannot silently truncate at the bcrypt byte boundary', () => {
  assert.equal(validateNewPassword('x'.repeat(72)), 'x'.repeat(72));
  assert.equal(validateNewPassword('é'.repeat(36)), 'é'.repeat(36));
  for (const value of ['x'.repeat(73), 'é'.repeat(37), 'short', null]) assert.throws(() => validateNewPassword(value));
});

test('production rejects sample and repetitive secrets', () => {
  for (const secret of [undefined, 'short', 'GENERATE_A_PRIVATE_SECRET_BEFORE_RUNNING', 'a'.repeat(64), 'replace-with-a-long-enough-private-secret']) assert.throws(() => assertProductionSecret(secret));
  assert.doesNotThrow(() => assertProductionSecret(newToken()));
});

test('medication schedules reject excessive dates and unknown frequencies without guessing doses', () => {
  const start = new Date(2026, 10, 17, 0), end = new Date(2026, 10, 17, 23, 59);
  assert.equal(generateMARSchedule(start, end, 'BD').length, 2);
  for (const frequency of ['PRN', 'anything', null, 'constructor']) assert.throws(() => generateMARSchedule(start, end, frequency));
  assert.throws(() => generateMARSchedule(new Date('invalid'), end, 'OD'));
  assert.throws(() => generateMARSchedule(end, start, 'OD'));
  assert.throws(() => generateMARSchedule(start, new Date(9999, 1, 1), 'OD'));
});

const decimal = (value: number) => new Prisma.Decimal(value);

test('demo reset cannot target the shared Jarvis application database', () => {
  assert.equal(isDisposableDatabase('postgresql://postgres:example@localhost:5432/healthcare_saas'), false);
  assert.equal(isDisposableDatabase('postgresql://postgres:example@localhost:5432/healthcare_saas_demo'), true);
  assert.equal(isDisposableDatabase('postgresql://postgres:example@localhost:5432/healthcare_saas_test'), true);
  assert.equal(isDisposableDatabase(undefined), false);
});

test('staff permissions fail closed and separate money, stock and clinical actions', () => {
  assert.equal(canAccess('DOCTOR', 'billing', 'POST'), false);
  assert.equal(canAccess('RECEPTIONIST', 'prescriptions', 'PATCH'), false);
  assert.equal(canAccess('PHARMACIST', 'inventory', 'POST'), true);
  assert.equal(canAccess('NURSE', 'ipd/medication-orders', 'POST'), false);
  assert.equal(canAccess('NURSE', 'ipd/mar', 'PATCH'), true);
  assert.equal(canAccess('ADMIN', 'admin', 'GET'), true);
  assert.equal(canAccess('ADMIN', 'unknown-resource', 'POST'), false);
  assert.equal(canAccess('FORGED_ROLE', 'patients', 'GET'), false);
  assert.equal(pageForRole('PHARMACIST'), '/pharmacist');
});

test('money and quantity inputs reject negative, nonfinite, fractional and blank values', () => {
  for (const bad of [-1, NaN, Infinity, '', ' ', 'bad', null, true, 0.001]) assert.throws(() => amount(bad, 'Payment'));
  for (const bad of [0, -1, 1.5, NaN, Infinity, true, null]) assert.throws(() => positiveInteger(bad, 'Quantity'));
  assert.equal(amount('123.45', 'Payment'), 123.45);
  assert.equal(amount(0, 'Discount'), 0);
  assert.throws(() => validatePrescriptionItems([{ medicineId: 'm', quantity: -2 }]));
});

test('patient access uses unguessable tokens and never accepts a phone number as a credential', async () => {
  const first = newToken(), second = newToken();
  assert.equal(validToken(first), true); assert.notEqual(first, second);
  assert.notEqual(hashToken(first), first); assert.equal(hashToken(first), hashToken(first));
  assert.equal(validToken('+919876543210'), false);
  const response = await patientRecords(new NextRequest('http://localhost/api/patient-portal?phone=%2B919876543210'));
  assert.equal(response.status, 401); assert.equal(response.headers.get('cache-control'), 'no-store');
  const signIn = await patientSignIn(new NextRequest('http://localhost/api/patient-portal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: '+919876543210' }) }));
  assert.equal(signIn.status, 401);
  const crossSite = await patientSignIn(new NextRequest('http://localhost/api/patient-portal', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://other.example' }, body: JSON.stringify({ token: first }) }));
  assert.equal(crossSite.status, 401);
});

function paymentFixture() {
  const bill = { id: 'invoice-1', clinicId: 'clinic-a', paidAmount: decimal(0), balanceDue: decimal(100), status: 'PENDING', taxAmount: decimal(0), discountAmount: decimal(0) };
  const receipts = new Map<string, Record<string, unknown>>();
  const payments: unknown[] = [];
  const tx = {
    invoice: { findFirst: async ({ where }: { where: { id: string; clinicId: string } }) => where.id === bill.id && where.clinicId === bill.clinicId ? bill : null, update: async ({ data }: { data: object }) => Object.assign(bill, data) },
    iPDBill: { findFirst: async ({ where }: { where: { id: string; clinicId: string } }) => where.id === bill.id && where.clinicId === bill.clinicId ? bill : null, update: async ({ data }: { data: object }) => Object.assign(bill, data) },
    billingReceipt: { findUnique: async ({ where }: { where: { id: string } }) => receipts.get(where.id), create: async ({ data }: { data: Record<string, unknown> }) => { receipts.set(data.id as string, data); return data; } },
    payment: { create: async ({ data }: { data: unknown }) => payments.push(data) }, auditLog: { create: async () => ({}) },
  } as unknown as Prisma.TransactionClient;
  const input = { billId: bill.id, billType: 'OPD', amountPaid: 40, paymentMethod: 'CASH', requestId: 'payment-request-0001' };
  return { bill, receipts, payments, tx, input };
}

test('partial payment reduces the stored balance without inventing tax', async () => {
  const f = paymentFixture(); await recordPayment(f.tx, f.input, 'clinic-a', 'staff');
  assert.equal(Number(f.bill.balanceDue), 60); assert.equal(Number(f.bill.paidAmount), 40);
  assert.equal(f.bill.status, 'PARTIALLY_PAID'); assert.equal(Number(f.bill.taxAmount), 0); assert.equal(f.payments.length, 1);
});

test('repeating a payment request records it once; changing a reused request is rejected', async () => {
  const f = paymentFixture();
  await recordPayment(f.tx, f.input, 'clinic-a', 'staff'); await recordPayment(f.tx, f.input, 'clinic-a', 'staff');
  assert.equal(f.payments.length, 1); assert.equal(Number(f.bill.balanceDue), 60);
  await assert.rejects(recordPayment(f.tx, { ...f.input, amountPaid: 20 }, 'clinic-a', 'staff'), /already been used/);
});

test('overpayment, cross-clinic payments and desk tax/discount changes fail before mutation', async () => {
  const f = paymentFixture();
  await assert.rejects(recordPayment(f.tx, { ...f.input, amountPaid: 101 }, 'clinic-a', 'staff'), /exceeds/);
  await assert.rejects(recordPayment(f.tx, f.input, 'clinic-b', 'staff'), /not found/);
  await assert.rejects(recordPayment(f.tx, { ...f.input, discountPercent: 18 }, 'clinic-a', 'staff'), /adjustments/);
  await assert.rejects(recordPayment(f.tx, { ...f.input, paymentMethod: 'CARD' }, 'clinic-a', 'staff'), /Invalid/);
  assert.equal(f.payments.length, 0); assert.equal(Number(f.bill.balanceDue), 100);
});

test('IPD receipts are not inserted into charge lines', async () => {
  const f = paymentFixture(); await recordPayment(f.tx, { ...f.input, billType: 'IPD' }, 'clinic-a', 'staff');
  assert.equal(Number(f.bill.balanceDue), 60); assert.equal(f.receipts.size, 1); assert.equal(f.payments.length, 0);
});

function dispensingFixture(stock = 3, expired = false, conflict = false) {
  const rx = { id: 'rx-1', patientId: 'patient-a', status: 'SENT_TO_PHARMACY', items: [{ id: 'item-1', medicineId: 'medicine-a', quantity: 2, dispensedQty: 0, medicine: { name: 'Example medicine', strength: '10mg' } }] };
  const batch = { id: 'batch-a', medicineId: 'medicine-a', quantity: stock, status: 'ACTIVE', expiryDate: new Date(Date.now() + (expired ? -1 : 1) * 86400000), batchNumber: 'A', sellingPrice: decimal(2.25) };
  const invoices: Record<string, unknown>[] = [], movements: Record<string, unknown>[] = [];
  const tx = {
    prescription: { findFirst: async ({ where }: { where: { patient: { clinicId: string } } }) => where.patient.clinicId === 'clinic-a' ? rx : null, update: async ({ data }: { data: object }) => Object.assign(rx, data) },
    medicineBatch: {
      findMany: async ({ where }: { where: { expiryDate: { gt: Date }; medicine: { clinicId: string } } }) => { assert.equal(where.medicine.clinicId, 'clinic-a'); return batch.expiryDate > where.expiryDate.gt && batch.quantity > 0 && batch.status === 'ACTIVE' ? [{ ...batch }] : []; },
      updateMany: async ({ where, data }: { where: { quantity: number }; data: { quantity: { decrement: number }; status?: string } }) => { if (conflict || where.quantity !== batch.quantity) return { count: 0 }; batch.quantity -= data.quantity.decrement; batch.status = data.status || batch.status; return { count: 1 }; },
    },
    stockMovement: { create: async ({ data }: { data: Record<string, unknown> }) => movements.push(data) },
    prescriptionItem: { update: async ({ data }: { data: { dispensedQty: number } }) => { rx.items[0].dispensedQty = data.dispensedQty; } },
    invoice: { create: async ({ data }: { data: Record<string, unknown> }) => invoices.push(data) }, auditLog: { create: async () => ({}) },
  } as unknown as Prisma.TransactionClient;
  return { rx, batch, invoices, movements, tx };
}

test('dispensing deducts valid stock, marks fulfillment and creates one accurate medicine invoice', async () => {
  const f = dispensingFixture(); await dispensePrescription(f.tx, 'rx-1', 'clinic-a', 'pharmacist');
  assert.equal(f.batch.quantity, 1); assert.equal(f.rx.items[0].dispensedQty, 2); assert.equal(f.rx.status, 'DISPENSED');
  assert.equal(f.movements[0].quantity, -2); assert.equal(f.invoices.length, 1); assert.equal(Number(f.invoices[0].totalAmount), 4.50);
  await assert.rejects(dispensePrescription(f.tx, 'rx-1', 'clinic-a', 'pharmacist'), /not awaiting/);
  assert.equal(f.batch.quantity, 1); assert.equal(f.invoices.length, 1);
});

test('expired or insufficient stock and concurrent stock changes cannot complete dispensing', async () => {
  for (const f of [dispensingFixture(1), dispensingFixture(3, true), dispensingFixture(3, false, true)]) {
    await assert.rejects(dispensePrescription(f.tx, 'rx-1', 'clinic-a', 'pharmacist'), /stock|Stock/);
    assert.equal(f.rx.status, 'SENT_TO_PHARMACY'); assert.equal(f.invoices.length, 0);
  }
  const f = dispensingFixture(); await assert.rejects(dispensePrescription(f.tx, 'rx-1', 'clinic-b', 'pharmacist'), /not found/);
});

test('draft templates do not invent stable vitals or counseling', () => {
  const draft = generateFallbackSOAP({});
  assert.match(draft, /Not recorded/); assert.doesNotMatch(draft, /Vitals stable|Advised on diet|Continue prescribed/);
});

test('unknown ages stay unknown and birthdays are accounted for', () => {
  const today = new Date(2026, 10, 14, 12);
  assert.equal(patientAge(null, today), null);
  assert.equal(patientAge('invalid', today), null);
  assert.equal(patientAge('2027-01-01', today), null);
  assert.equal(patientAge('2000-12-01', today), 25);
  assert.equal(patientAge('2000-11-01', today), 26);
});
