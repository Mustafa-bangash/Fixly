import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth,requireRole } from '../middleware/authMiddleware.js';
import { listCaseNotifications,readCaseNotification } from '../services/caseNotificationService.js';
const router=Router();
router.use((_req,res,next)=>{res.set('Cache-Control','private, no-store');next();});
router.use(requireAuth,requireRole('CUSTOMER','PROVIDER'));
const actor=req=>({userId:req.user.id,role:req.user.role,session:req.authSession});
router.get('/',async(req,res,next)=>{try{res.json(await listCaseNotifications(actor(req),req.query));}catch(e){next(e);}});
router.post('/:id/read',rateLimit({windowMs:60000,limit:120,keyGenerator:req=>req.user.id,standardHeaders:'draft-8',legacyHeaders:false}),async(req,res,next)=>{try{
 if(Object.keys(req.query).length)return res.status(400).json({message:'Invalid notification query.'});
 res.json(await readCaseNotification(actor(req),req.params.id,req.body??{}));
}catch(e){next(e);}});
router.use((e,_req,res,_next)=>res.status(e.status??500).json({message:e.status&&e.status<500?e.message:'Unable to load notifications. Please try again.'}));
export default router;
