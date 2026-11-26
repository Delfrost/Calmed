import { Prisma } from '@prisma/client';
import { ApiError, amount } from '@/lib/api-error';
import { withClinicAccess } from '@/lib/api-access';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { TPAStatus } from '@/types';

// GET: Fetch TPA insurance records
async function handleGET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const status = searchParams.get('status') as TPAStatus | null;
  const search = searchParams.get('search') || '';

  try {
    const where: Prisma.TPARecordWhereInput = {
      admission: {
        clinicId: session.user.clinicId,
      },
      ...(status ? { status } : {}),
      ...(search
        ? {
            OR: [
              { insurerName: { contains: search, mode: 'insensitive' } },
              { policyNumber: { contains: search } },
              { tpaName: { contains: search, mode: 'insensitive' } },
              {
                admission: {
                  patient: {
                    OR: [
                      { firstName: { contains: search, mode: 'insensitive' } },
                      { lastName: { contains: search, mode: 'insensitive' } },
                      { phone: { contains: search } },
                    ],
                  },
                },
              },
            ],
          }
        : {}),
    };

    const tpaRecords = await prisma.tPARecord.findMany({
      where,
      include: {
        admission: {
          include: {
            patient: true,
            bed: {
              include: {
                room: {
                  include: {
                    ward: true,
                  },
                },
              },
            },
          },
        },
      },
      orderBy: {
        updatedAt: 'desc',
      },
    });

    return NextResponse.json({ tpaRecords });
  } catch (error) {
    if (error instanceof ApiError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Failed to fetch TPA records:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { error: 'Failed to fetch TPA records' },
      { status: 500 }
    );
  }
}

// POST: Create TPA record
async function handlePOST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const {
      admissionId,
      insurerName,
      policyNumber,
      tpaName,
      memberId,
      preAuthAmount,
      approvedAmount,
      claimAmount,
      settledAmount,
      status = 'PRE_AUTH_PENDING',
      notes,
    } = body;

    if (!admissionId || !insurerName || !policyNumber) {
      return NextResponse.json(
        { error: 'admissionId, insurerName and policyNumber are required' },
        { status: 400 }
      );
    }

    // Check duplicate TPA record
    const existing = await prisma.tPARecord.findUnique({
      where: { admissionId },
    });

    if (existing) {
      return NextResponse.json(
        { error: 'TPA record already exists for this admission' },
        { status: 409 }
      );
    }

    const tpaRecord = await prisma.tPARecord.create({
      data: {
        admissionId,
        insurerName,
        policyNumber,
        tpaName: tpaName || null,
        memberId: memberId || null,
        preAuthAmount: preAuthAmount === null || preAuthAmount === undefined || preAuthAmount === '' ? null : amount(preAuthAmount, 'Insurance amount'),
        approvedAmount: approvedAmount === null || approvedAmount === undefined || approvedAmount === '' ? null : amount(approvedAmount, 'Insurance amount'),
        claimAmount: claimAmount === null || claimAmount === undefined || claimAmount === '' ? null : amount(claimAmount, 'Insurance amount'),
        settledAmount: settledAmount === null || settledAmount === undefined || settledAmount === '' ? null : amount(settledAmount, 'Insurance amount'),
        status: status as TPAStatus,
        notes: notes || null,
      },
    });

    return NextResponse.json({ tpaRecord }, { status: 201 });
  } catch (error) {
    if (error instanceof ApiError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Failed to create TPA record:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { error: 'Failed to create TPA record' },
      { status: 500 }
    );
  }
}

// PATCH: Update TPA record
async function handlePATCH(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const {
      id,
      status,
      insurerName,
      policyNumber,
      tpaName,
      memberId,
      preAuthAmount,
      approvedAmount,
      claimAmount,
      settledAmount,
      preAuthDocUrl,
      claimDocUrl,
      notes,
    } = body;

    if (!id) {
      return NextResponse.json({ error: 'id is required' }, { status: 400 });
    }

    const current = await prisma.tPARecord.findUnique({
      where: { id },
      include: {
        admission: true,
      },
    });

    if (!current || current.admission.clinicId !== session.user.clinicId) {
      return NextResponse.json({ error: 'TPA record not found' }, { status: 404 });
    }

    const updateData: Prisma.TPARecordUncheckedUpdateInput = {};
    if (status) updateData.status = status as TPAStatus;
    if (insurerName) updateData.insurerName = insurerName;
    if (policyNumber) updateData.policyNumber = policyNumber;
    if (tpaName !== undefined) updateData.tpaName = tpaName;
    if (memberId !== undefined) updateData.memberId = memberId;
    if (preAuthAmount !== undefined) updateData.preAuthAmount = preAuthAmount === null || preAuthAmount === undefined || preAuthAmount === '' ? null : amount(preAuthAmount, 'Insurance amount');
    if (approvedAmount !== undefined) updateData.approvedAmount = approvedAmount === null || approvedAmount === undefined || approvedAmount === '' ? null : amount(approvedAmount, 'Insurance amount');
    if (claimAmount !== undefined) updateData.claimAmount = claimAmount === null || claimAmount === undefined || claimAmount === '' ? null : amount(claimAmount, 'Insurance amount');
    if (settledAmount !== undefined) updateData.settledAmount = settledAmount === null || settledAmount === undefined || settledAmount === '' ? null : amount(settledAmount, 'Insurance amount');
    if (preAuthDocUrl !== undefined) updateData.preAuthDocUrl = preAuthDocUrl;
    if (claimDocUrl !== undefined) updateData.claimDocUrl = claimDocUrl;
    if (notes !== undefined) updateData.notes = notes;

    const tpaRecord = await prisma.tPARecord.update({
      where: { id },
      data: updateData,
    });

    return NextResponse.json({ tpaRecord });
  } catch (error) {
    if (error instanceof ApiError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Failed to update TPA record:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { error: 'Failed to update TPA record' },
      { status: 500 }
    );
  }
}

export const GET = withClinicAccess('ipd/tpa', handleGET);
export const POST = withClinicAccess('ipd/tpa', handlePOST);
export const PATCH = withClinicAccess('ipd/tpa', handlePATCH);
