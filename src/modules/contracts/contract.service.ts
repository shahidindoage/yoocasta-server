import prisma from '../../config/db';
import { sendEmail, contractReminderTemplate } from '../../config/email';

const R2_BASE = process.env.R2_PUBLIC_URL as string;

const VALID_REMINDER_TYPES = ['30_DAY', '15_DAY', '7_DAY', 'EXPIRED'];

interface TalentApplicationMapping {
  talentUserId: string;
  applicationId: string;
}

interface CreateContractInput {
  jobId: string;
  companyIds?: string[];
  talentApplicationMappings: TalentApplicationMapping[];
  projectName?: string;
  contractStart: string;
  contractExpiry: string;
  usageDurationDays?: number;
  usageDurationLabel?: string;
  notes?: string;
}

const talentSelect = {
  select: {
    id: true,
    firstName: true,
    lastName: true,
    username: true,
    email: true,
    image: true,
  },
} as const;

const contractDetailInclude = {
  job: { select: { id: true, title: true } },
  company: { select: { id: true, companyName: true, logo: true } },
  talents: {
    include: {
      talent: talentSelect,
      application: { select: { id: true, status: true } },
    },
  },
  renewalHistory: {
    orderBy: { createdAt: 'desc' as const },
    include: { updater: { select: { id: true, firstName: true, lastName: true } } },
  },
  creator: { select: { id: true, firstName: true, lastName: true } },
  lastUpdater: { select: { id: true, firstName: true, lastName: true } },
};

const isExpiringSoon = (status: string, contractExpiry: Date): boolean => {
  if (status !== 'ACTIVE') return false;
  const now = new Date();
  const threshold = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  return contractExpiry <= threshold;
};

const differenceInDays = (dateLeft: Date, dateRight: Date): number => {
  const msPerDay = 24 * 60 * 60 * 1000;
  const utcLeft = Date.UTC(dateLeft.getFullYear(), dateLeft.getMonth(), dateLeft.getDate());
  const utcRight = Date.UTC(dateRight.getFullYear(), dateRight.getMonth(), dateRight.getDate());
  return Math.round((utcLeft - utcRight) / msPerDay);
};

// createdBy/lastUpdatedBy/updatedBy FK to the `User` table. Admin IDs live in a
// separate `Admin` table, so admins must leave these columns null.
const actorIdForRole = (userRole: string, userId: string): string | null =>
  userRole === 'ADMIN' ? null : userId;

const mapTalent = (t: any) => {
  const fullName = `${t.talent.firstName || ''} ${t.talent.lastName || ''}`.trim() || t.talent.username || 'Talent';
  return {
    id: t.id,
    talentUserId: t.talentUserId,
    applicationId: t.applicationId,
    name: fullName,
    username: t.talent.username,
    email: t.talent.email,
    image: t.talent.image ? `${R2_BASE}/profile/${t.talent.image}` : null,
    applicationStatus: t.application?.status ?? null,
  };
};

const mapContract = (c: any) => ({
  id: c.id,
  jobId: c.jobId,
  companyId: c.companyId,
  projectName: c.projectName,
  contractStart: c.contractStart,
  contractExpiry: c.contractExpiry,
  usageDurationDays: c.usageDurationDays,
  usageDurationLabel: c.usageDurationLabel,
  status: c.status,
  isExpiringSoon: isExpiringSoon(c.status, c.contractExpiry),
  notes: c.notes,
  createdBy: c.createdBy,
  lastUpdatedBy: c.lastUpdatedBy,
  createdAt: c.createdAt,
  updatedAt: c.updatedAt,
});

export const createContract = async (userId: string, userRole: string, input: CreateContractInput) => {
  const { jobId, talentApplicationMappings, contractStart, contractExpiry } = input;

  if (!jobId || !Array.isArray(talentApplicationMappings) || talentApplicationMappings.length === 0) {
    throw { statusCode: 400, message: 'jobId and talentApplicationMappings are required' };
  }
  if (!contractStart || !contractExpiry) {
    throw { statusCode: 400, message: 'contractStart and contractExpiry are required' };
  }

  const start = new Date(contractStart);
  const expiry = new Date(contractExpiry);
  if (isNaN(start.getTime()) || isNaN(expiry.getTime())) {
    throw { statusCode: 400, message: 'Invalid contract dates' };
  }
  if (expiry <= start) {
    throw { statusCode: 400, message: 'contractExpiry must be after contractStart' };
  }

  const job = await prisma.job.findUnique({ where: { id: jobId } });
  if (!job) throw { statusCode: 404, message: 'Job not found' };

  if (userRole === 'RECRUITER') {
    const company = await prisma.companyProfile.findUnique({ where: { userId } });
    if (!company || company.id !== job.companyId) {
      throw { statusCode: 403, message: 'You do not own this job' };
    }
  }

  const companyId = input.companyIds && input.companyIds.length > 0 ? input.companyIds[0] : job.companyId;

  const applicationIds = talentApplicationMappings.map(m => m.applicationId);
  const applications = await prisma.application.findMany({
    where: { id: { in: applicationIds } },
    select: { id: true, userId: true, role: { select: { jobId: true } } },
  });

  const applicationMap = new Map(applications.map(a => [a.id, a]));
  const seenTalents = new Set<string>();
  const seenApplications = new Set<string>();

  for (const mapping of talentApplicationMappings) {
    const app = applicationMap.get(mapping.applicationId);
    if (!app) throw { statusCode: 400, message: `Application ${mapping.applicationId} not found` };
    if (app.userId !== mapping.talentUserId) {
      throw { statusCode: 400, message: `Application ${mapping.applicationId} does not belong to the given talent` };
    }
    if (app.role.jobId !== jobId) {
      throw { statusCode: 400, message: `Application ${mapping.applicationId} is not for job ${jobId}` };
    }
    if (seenTalents.has(mapping.talentUserId)) {
      throw { statusCode: 400, message: `Duplicate talent ${mapping.talentUserId} in mappings` };
    }
    if (seenApplications.has(mapping.applicationId)) {
      throw { statusCode: 400, message: `Duplicate application ${mapping.applicationId} in mappings` };
    }
    seenTalents.add(mapping.talentUserId);
    seenApplications.add(mapping.applicationId);
  }

  const contract = await prisma.$transaction(async tx => {
    const created = await tx.contractUsage.create({
      data: {
        jobId,
        companyId,
        projectName: input.projectName || null,
        contractStart: start,
        contractExpiry: expiry,
        usageDurationDays: input.usageDurationDays ?? null,
        usageDurationLabel: input.usageDurationLabel || null,
        notes: input.notes || null,
        status: 'ACTIVE',
        createdBy: actorIdForRole(userRole, userId),
        lastUpdatedBy: actorIdForRole(userRole, userId),
        talents: {
          create: talentApplicationMappings.map(mapping => ({
            talentUserId: mapping.talentUserId,
            applicationId: mapping.applicationId,
          })),
        },
      },
      include: contractDetailInclude,
    });
    return created;
  });

  return {
    ...mapContract(contract),
    jobTitle: contract.job.title,
    company: {
      id: contract.company.id,
      companyName: contract.company.companyName,
      logo: contract.company.logo ? `${R2_BASE}/profile/${contract.company.logo}` : null,
    },
    talents: contract.talents.map(mapTalent),
  };
};

export const getContracts = async (options: {
  status?: string;
  companyId?: string;
  search?: string;
  sort?: string;
  page: number;
  limit: number;
}) => {
  const { status, companyId, search, sort } = options;
  const page = options.page || 1;
  const limit = options.limit || 20;

  const where: any = {};
  if (status === 'EXPIRING_SOON') {
    const now = new Date();
    where.status = 'ACTIVE';
    where.contractExpiry = { lte: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000) };
  } else if (status === 'ACTIVE') {
    const now = new Date();
    where.status = 'ACTIVE';
    where.contractExpiry = { gt: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000) };
  } else if (status) {
    where.status = status;
  }
  if (companyId) where.companyId = companyId;
  if (search) {
    where.OR = [
      { projectName: { contains: search, mode: 'insensitive' } },
      { job: { title: { contains: search, mode: 'insensitive' } } },
    ];
  }

  let orderBy: any = { contractExpiry: 'asc' };
  if (sort === 'expiry_desc') orderBy = { contractExpiry: 'desc' };
  else if (sort === 'newest') orderBy = { createdAt: 'desc' };
  else if (sort === 'oldest') orderBy = { createdAt: 'asc' };

  const [total, contracts] = await Promise.all([
    prisma.contractUsage.count({ where }),
    prisma.contractUsage.findMany({
      where,
      include: contractDetailInclude,
      orderBy,
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  return {
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
    contracts: contracts.map(c => ({
      ...mapContract(c),
      jobTitle: c.job.title,
      company: {
        id: c.company.id,
        companyName: c.company.companyName,
        logo: c.company.logo ? `${R2_BASE}/profile/${c.company.logo}` : null,
      },
      talents: c.talents.map(mapTalent),
    })),
  };
};

export const renewContract = async (contractId: string, userId: string, userRole: string, input: {
  newExpiryDate: string;
  remarks?: string;
  usageDurationDays?: number;
  usageDurationLabel?: string;
}) => {
  const { newExpiryDate, remarks, usageDurationDays, usageDurationLabel } = input;
  if (!newExpiryDate) throw { statusCode: 400, message: 'newExpiryDate is required' };

  const contract = await prisma.contractUsage.findUnique({ where: { id: contractId } });
  if (!contract) throw { statusCode: 404, message: 'Contract not found' };
  if (contract.status !== 'ACTIVE' && contract.status !== 'EXPIRED') {
    throw { statusCode: 400, message: `Cannot renew a contract with status ${contract.status}` };
  }

  const newExpiry = new Date(newExpiryDate);
  if (isNaN(newExpiry.getTime())) throw { statusCode: 400, message: 'Invalid newExpiryDate' };
  if (newExpiry <= contract.contractStart) {
    throw { statusCode: 400, message: 'newExpiryDate must be after contractStart' };
  }

  const updated = await prisma.$transaction(async tx => {
    await tx.renewalHistory.create({
      data: {
        contractUsageId: contractId,
        action: 'RENEWED',
        oldExpiryDate: contract.contractExpiry,
        newExpiryDate: newExpiry,
        remarks: remarks || null,
        updatedBy: actorIdForRole(userRole, userId),
      },
    });

    await tx.contractReminder.deleteMany({ where: { contractUsageId: contractId } });

    const updatedContract = await tx.contractUsage.update({
      where: { id: contractId },
      data: {
        contractExpiry: newExpiry,
        status: 'ACTIVE',
        usageDurationDays: usageDurationDays ?? contract.usageDurationDays,
        usageDurationLabel: usageDurationLabel ?? contract.usageDurationLabel,
        lastUpdatedBy: actorIdForRole(userRole, userId),
      },
      include: contractDetailInclude,
    });
    return updatedContract;
  });

  return {
    ...mapContract(updated),
    jobTitle: updated.job.title,
    company: {
      id: updated.company.id,
      companyName: updated.company.companyName,
      logo: updated.company.logo ? `${R2_BASE}/profile/${updated.company.logo}` : null,
    },
    talents: updated.talents.map(mapTalent),
  };
};

export const closeContract = async (contractId: string, userId: string, userRole: string, remarks?: string) => {
  const contract = await prisma.contractUsage.findUnique({ where: { id: contractId } });
  if (!contract) throw { statusCode: 404, message: 'Contract not found' };
  if (contract.status === 'NOT_RENEWED') {
    throw { statusCode: 400, message: 'Contract is already marked as not renewed' };
  }

  const updated = await prisma.$transaction(async tx => {
    await tx.renewalHistory.create({
      data: {
        contractUsageId: contractId,
        action: 'NOT_RENEWED',
        oldExpiryDate: contract.contractExpiry,
        newExpiryDate: null,
        remarks: remarks || null,
        updatedBy: actorIdForRole(userRole, userId),
      },
    });

    const updatedContract = await tx.contractUsage.update({
      where: { id: contractId },
      data: { status: 'NOT_RENEWED', lastUpdatedBy: actorIdForRole(userRole, userId) },
      include: contractDetailInclude,
    });
    return updatedContract;
  });

  return {
    ...mapContract(updated),
    jobTitle: updated.job.title,
    company: {
      id: updated.company.id,
      companyName: updated.company.companyName,
      logo: updated.company.logo ? `${R2_BASE}/profile/${updated.company.logo}` : null,
    },
    talents: updated.talents.map(mapTalent),
  };
};

export const getContractById = async (contractId: string, userId: string, userRole: string) => {
  const contract = await prisma.contractUsage.findUnique({
    where: { id: contractId },
    include: contractDetailInclude,
  });
  if (!contract) throw { statusCode: 404, message: 'Contract not found' };

  if (userRole === 'RECRUITER') {
    const company = await prisma.companyProfile.findUnique({ where: { userId } });
    if (!company || company.id !== contract.companyId) {
      throw { statusCode: 403, message: 'You do not have access to this contract' };
    }
  }

  return {
    ...mapContract(contract),
    jobTitle: contract.job.title,
    company: {
      id: contract.company.id,
      companyName: contract.company.companyName,
      logo: contract.company.logo ? `${R2_BASE}/profile/${contract.company.logo}` : null,
    },
    talents: contract.talents.map(mapTalent),
    renewalHistory: contract.renewalHistory.map(h => ({
      id: h.id,
      action: h.action,
      oldExpiryDate: h.oldExpiryDate,
      newExpiryDate: h.newExpiryDate,
      remarks: h.remarks,
      updatedBy: h.updatedBy,
      updatedByName: h.updater ? `${h.updater.firstName || ''} ${h.updater.lastName || ''}`.trim() : null,
      createdAt: h.createdAt,
    })),
  };
};

export const deleteContract = async (contractId: string) => {
  const contract = await prisma.contractUsage.findUnique({
    where: { id: contractId },
    select: { id: true },
  });
  if (!contract) throw { statusCode: 404, message: 'Contract not found' };

  await prisma.$transaction(async tx => {
    await tx.contractReminder.deleteMany({ where: { contractUsageId: contractId } });
    await tx.renewalHistory.deleteMany({ where: { contractUsageId: contractId } });
    await tx.contractUsageTalent.deleteMany({ where: { contractUsageId: contractId } });
    await tx.contractUsage.delete({ where: { id: contractId } });
  });

  return { id: contractId };
};

export const processContractExpiries = async () => {
  const contracts = await prisma.contractUsage.findMany({
    where: { status: 'ACTIVE' },
    include: {
      job: { select: { id: true, title: true } },
      company: { select: { id: true, companyName: true, user: { select: { email: true } } } },
      reminders: { select: { reminderType: true } },
    },
  });

  const now = new Date();
  const results: { contractId: string; reminderType: string; action: string }[] = [];

  for (const contract of contracts) {
    const diffDays = differenceInDays(contract.contractExpiry, now);
    let reminderType: string | null = null;

    if (diffDays < 0) {
      reminderType = 'EXPIRED';
    } else if (diffDays <= 7) {
      reminderType = '7_DAY';
    } else if (diffDays <= 15) {
      reminderType = '15_DAY';
    } else if (diffDays <= 30) {
      reminderType = '30_DAY';
    }

    if (!reminderType) continue;

    const existing = contract.reminders.some(r => r.reminderType === reminderType);
    if (existing) continue;

    try {
      await prisma.$transaction(async tx => {
        await tx.contractReminder.create({
          data: { contractUsageId: contract.id, reminderType },
        });

        if (reminderType === 'EXPIRED') {
          await tx.contractUsage.update({
            where: { id: contract.id },
            data: { status: 'EXPIRED' },
          });
        }
      });

      await sendContractNotification(contract, reminderType);
      results.push({ contractId: contract.id, reminderType, action: reminderType === 'EXPIRED' ? 'marked-expired' : 'notified' });
    } catch (err) {
      console.error(`Contract cron failed for contract ${contract.id} (${reminderType}):`, err);
    }
  }

  return results;
};

export const sendContractNotification = async (contract: any, reminderType: string) => {
  if (!VALID_REMINDER_TYPES.includes(reminderType)) return;

  const expiryDate = contract.contractExpiry
    ? new Date(contract.contractExpiry).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
    : 'N/A';

  const recipientEmail = contract.company?.user?.email;
  if (!recipientEmail) {
    console.error(`Contract notification skipped: no company email for contract ${contract.id}`);
    return;
  }

  await sendEmail(
    recipientEmail,
    `Contract Reminder — ${contract.projectName || contract.job?.title || 'Contract'} — Yoocasta`,
    contractReminderTemplate(
      contract.company.companyName || 'Company',
      contract.projectName || contract.job?.title || 'Contract',
      contract.job?.title || 'Untitled Job',
      expiryDate,
      reminderType
    )
  );
};
