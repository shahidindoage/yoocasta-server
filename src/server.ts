import dotenv from 'dotenv';
dotenv.config();

import app from './app';
import prisma from './config/db';
import { startContractCron } from './jobs/contractCron';

const PORT = process.env.PORT || 3000;

async function main() {
  try {
    await prisma.$connect();
    console.log('✅ Database connected');

    startContractCron();

    app.listen(PORT, () => {
      console.log(`✅ Server running on http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error('Failed to start server:', err);
    process.exit(1);
  }
}

main();