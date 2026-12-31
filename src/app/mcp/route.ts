import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { timingSafeEqual } from 'node:crypto';
import { db, workspaceId } from '@/lib/db';

export const runtime='nodejs';
const requestSchema=z.object({client_name:z.string().min(1).max(160),project_name:z.string().min(1).max(200),title:z.string().min(1).max(240),deliverables:z.array(z.string().min(1).max(500)).min(1).max(40),deliverable_description:z.string().max(3000).default(''),price_amount:z.number().nonnegative(),currency:z.string().length(3).default('INR'),revision_rounds:z.number().int().min(0).max(30),due_date:z.string().date().nullable().optional(),exclusions:z.array(z.string().max(500)).default([]),notes:z.string().max(3000).default('')});
const handler=createMcpHandler(()=>{
 const server=new McpServer({name:'ClientProof',version:'1.0.0'});
 server.registerTool('create_approval_draft',{description:'Create a private draft approval request in ClientProof. It stays a draft until its owner reviews and publishes it.',inputSchema:requestSchema},async(input)=>{
  if(!db||!workspaceId) throw new Error('ClientProof storage is not configured.'); const {data,error}=await db.from('approval_requests').insert({...input,workspace_id:workspaceId,status:'draft'}).select('id,status').single(); if(error||!data)throw new Error('Could not save this approval draft.'); const origin=process.env.NEXT_PUBLIC_APP_URL||'http://localhost:3000'; return {content:[{type:'text',text:JSON.stringify({id:data.id,status:data.status,dashboard_url:`${origin}/dashboard/${data.id}`})}]};
 });
 server.registerTool('list_approval_requests',{description:'List saved ClientProof approval requests from this workspace.',inputSchema:{limit:z.number().int().min(1).max(100).default(20),status:z.enum(['draft','pending','approved','changes_requested']).optional()}},async({limit,status})=>{
  if(!db||!workspaceId)throw new Error('ClientProof storage is not configured.'); let q=db.from('approval_requests').select('id,title,client_name,project_name,status,current_revision,price_amount,currency,revision_rounds,created_at,updated_at').eq('workspace_id',workspaceId).order('updated_at',{ascending:false}).limit(limit);if(status)q=q.eq('status',status);const {data,error}=await q;if(error)throw new Error('Could not load approval requests.');return {content:[{type:'text',text:JSON.stringify(data||[])}]};
 });
 server.registerTool('get_approval_request',{description:'Get one saved ClientProof request and all of its immutable published revision snapshots and decision events.',inputSchema:{request_id:z.string().uuid()}},async({request_id})=>{
  if(!db||!workspaceId)throw new Error('ClientProof storage is not configured.');const {data:request}=await db.from('approval_requests').select('*').eq('id',request_id).eq('workspace_id',workspaceId).single();if(!request)throw new Error('Approval request not found.');const [{data:revisions},{data:events}]=await Promise.all([db.from('approval_revisions').select('id,revision_number,snapshot,created_at').eq('request_id',request_id).eq('workspace_id',workspaceId).order('revision_number',{ascending:true}),db.from('approval_events').select('id,event_type,comment,revision_id,created_at').eq('request_id',request_id).eq('workspace_id',workspaceId).order('created_at',{ascending:true})]);return {content:[{type:'text',text:JSON.stringify({request,revisions:revisions||[],events:events||[]})}]};
 });return server;
},{responseMode:'json'});
function validKey(auth:string|null){const key=process.env.MCP_API_KEY||'';if(!auth?.startsWith('Bearer ')||!key)return false;const offered=Buffer.from(auth.slice(7));const expected=Buffer.from(key);return offered.length===expected.length&&timingSafeEqual(offered,expected)}
export async function POST(request:Request){if(!validKey(request.headers.get('authorization')))return Response.json({error:'Unauthorized'},{status:401});return handler.fetch(request)}
export async function GET(request:Request){if(!validKey(request.headers.get('authorization')))return Response.json({error:'Unauthorized'},{status:401});return handler.fetch(request)}
export async function DELETE(request:Request){if(!validKey(request.headers.get('authorization')))return Response.json({error:'Unauthorized'},{status:401});return handler.fetch(request)}
