import dotenv from 'dotenv';
dotenv.config();

import prisma from '../config/db';
import { startContractCron } from './contractCron';

async function main() {
  try {
    await prisma.$connect();
    console.log('✅ Worker database connected');

    startContractCron();

    process.on('SIGINT', async () => {
      await prisma.$disconnect();
      process.exit(0);
    });
    process.on('SIGTERM', async () => {
      await prisma.$disconnect();
      process.exit(0);
    });
  } catch (err) {
    console.error('Failed to start worker:', err);
    process.exit(1);
  }
}

main();
