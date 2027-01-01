import { canReceiveEmergencyNotification } from './emergencyNotificationService.js';
import { socketAuth,canUseMarketplaceSocket } from '../middleware/socketAuth.js';
import { canSeeCaseNotification } from './caseNotificationService.js';
export function registerCaseNotificationSocket(io) {
  const namespace=io.of('/case-updates');
  namespace.use((socket,next)=>{
    const origin=socket.handshake.headers.origin;
    if(origin&&origin!==(process.env.CLIENT_URL||'http://localhost:5173'))return next(new Error('Authentication required'));
    return socketAuth(socket,error=>{
      if(error)return next(error);
      if(!['CUSTOMER','PROVIDER'].includes(socket.data.user?.role))return next(new Error('Authentication required'));
      next();
    });
  });
  namespace.on('connection',async socket=>{
    try{
      if(!(await canUseMarketplaceSocket(socket)))return socket.disconnect(true);
      await socket.join(`case-user:${socket.data.user.id}`);
      if(!socket.connected)return;
      socket.emit('cases:ready',{});
      socket.use(async(_packet,next)=>{if(await canUseMarketplaceSocket(socket))next();else socket.disconnect(true);});
      socket.on('cases:sync',async ack=>{if(!(await canUseMarketplaceSocket(socket)))return socket.disconnect(true);if(typeof ack==='function')ack({ok:true});});
    }catch{socket.disconnect(true);}
  });
  return async delivery=>{
    const recipients=await namespace.in(`case-user:${delivery.userId}`).fetchSockets();
    for(const socket of recipients){
      if(socket.data.user?.id!==delivery.userId||!(await canUseMarketplaceSocket(socket))){socket.disconnect(true);continue;}
      if(delivery.lifecycle && socket.data.user.role==='CUSTOMER') socket.emit('alerts:changed',{});
      else if(await canSeeCaseNotification(socket.data.user,delivery.source,delivery.caseId))socket.emit('cases:changed',{});
    }
  };
}

// Reuse the established authenticated namespace and server-assigned recipient rooms.
export function registerEmergencyNotificationPublisher(io) {
  const namespace = io.of('/case-updates');
  return async delivery => {
    const recipients = await namespace.in(`case-user:${delivery.userId}`).fetchSockets();
    for (const socket of recipients) {
      if (socket.data.user?.id !== delivery.userId || !(await canUseMarketplaceSocket(socket))) { socket.disconnect(true); continue; }
      if (await canReceiveEmergencyNotification(socket.data.user, delivery.notificationId)) socket.emit('emergencies:changed', {});
    }
  };
}
