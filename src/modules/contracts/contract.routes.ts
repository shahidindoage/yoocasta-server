import { Router } from 'express';
import * as contractController from './contract.controller';
import { authenticate } from '../../middleware/auth.middleware';
import { authorize, authorizeAdminTab } from '../../middleware/rbac.middleware';

const router = Router();

router.post('/', authenticate, authorize('ADMIN', 'RECRUITER'), contractController.createContract);
router.get('/', authenticate, authorize('ADMIN'), authorizeAdminTab('contracts'), contractController.getContracts);
router.post('/:id/renew', authenticate, authorize('ADMIN'), authorizeAdminTab('contracts'), contractController.renewContract);
router.post('/:id/close', authenticate, authorize('ADMIN'), authorizeAdminTab('contracts'), contractController.closeContract);
router.delete('/:id', authenticate, authorize('ADMIN'), authorizeAdminTab('contracts'), contractController.deleteContract);
router.get('/:id', authenticate, authorize('ADMIN', 'RECRUITER'), contractController.getContractById);

export default router;
