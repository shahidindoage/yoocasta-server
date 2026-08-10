import { Request, Response, NextFunction } from 'express';
import { AuthRequest } from '../../middleware/auth.middleware';
import * as contractService from './contract.service';
import { ApiResponse } from '../../utils/apiResponse';

export const createContract = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const userId = req.user!.userId;
    const userRole = req.user!.role;
    const result = await contractService.createContract(userId, userRole, req.body);
    return ApiResponse.success(res, result, 'Contract created', 201);
  } catch (err) {
    next(err);
  }
};

export const getContracts = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 20;
    const result = await contractService.getContracts({
      status: req.query.status as string | undefined,
      companyId: req.query.companyId as string | undefined,
      search: req.query.search as string | undefined,
      sort: req.query.sort as string | undefined,
      page,
      limit,
    });
    return ApiResponse.success(res, result);
  } catch (err) {
    next(err);
  }
};

export const renewContract = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const userId = req.user!.userId;
    const userRole = req.user!.role;
    const result = await contractService.renewContract(id, userId, userRole, req.body);
    return ApiResponse.success(res, result, 'Contract renewed');
  } catch (err) {
    next(err);
  }
};

export const closeContract = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const userId = req.user!.userId;
    const userRole = req.user!.role;
    const remarks = req.body.remarks as string | undefined;
    const result = await contractService.closeContract(id, userId, userRole, remarks);
    return ApiResponse.success(res, result, 'Contract marked as not renewed');
  } catch (err) {
    next(err);
  }
};

export const getContractById = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const userId = req.user!.userId;
    const userRole = req.user!.role;
    const result = await contractService.getContractById(id, userId, userRole);
    return ApiResponse.success(res, result);
  } catch (err) {
    next(err);
  }
};

export const deleteContract = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const result = await contractService.deleteContract(id);
    return ApiResponse.success(res, result, 'Contract deleted');
  } catch (err) {
    next(err);
  }
};
