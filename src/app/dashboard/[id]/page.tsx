import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ArrowLeft, ArrowUpRight, Check, FileCheck2, History } from 'lucide-react';
import { db, workspaceId } from '@/lib/db';
import { ownerOk } from '@/lib/auth';
import { publishRequest, saveDraft } from '@/app/actions';

type RequestRow = {
  id:string; client_name:string; project_name:string; title:string; deliverable_description:string;
  deliverables:string[]; price_amount:number; currency:string; revision_rounds:number; due_date:string|null;
  exclusions:string[]; notes:string; status:string; current_revision:number;
};

export default async function Editor({ params, searchParams }: { params:Promise<{id:string}>; searchParams:Promise<{published?:string;error?:string}> }) {
  if (!(await ownerOk())) redirect('/dashboard');
  if (!db) return <main className="dashboard-shell">Database configuration is missing.</main>;
  const { id } = await params;
  const query = await searchParams;
  const isNew = id === 'new';
  const blank:RequestRow = { id:'', client_name:'', project_name:'', title:'', deliverable_description:'', deliverables:[], price_amount:0, currency:'INR', revision_rounds:2, due_date:null, exclusions:[], notes:'', status:'draft', current_revision:0 };
  let request = blank;
  let revisions:Array<{id:string;revision_number:number;created_at:string;snapshot:Record<string,unknown>}> = [];
  if (!isNew) {
    const { data } = await db.from('approval_requests').select('id,client_name,project_name,title,deliverable_description,deliverables,price_amount,currency,revision_rounds,due_date,exclusions,notes,status,current_revision').eq('id',id).eq('workspace_id',workspaceId).single();
    if (!data) notFound();
    request = data as RequestRow;
    const result = await db.from('approval_revisions').select('id,revision_number,created_at,snapshot').eq('request_id',id).eq('workspace_id',workspaceId).order('revision_number',{ascending:false});
    revisions = (result.data || []) as typeof revisions;
  }
  return <main className="dashboard-shell">
    <header className="dash-header"><Link href="/" className="brand"><span className="brand-mark"><FileCheck2 size={16}/></span>clientproof</Link><Link href="/dashboard" className="back-link"><ArrowLeft size={15}/> All requests</Link></header>
    <section className="editor-main">
      <div className="editor-title"><div><div className="eyebrow">{isNew?'NEW APPROVAL REQUEST':`REQUEST · ${request.status.toUpperCase().replace('_',' ')}`}</div><h1>{isNew?'Build the brief.':request.title||'Edit approval request'}</h1><p>Make the agreement clear before it reaches your client.</p></div>{!isNew&&<span className={`status status-${request.status}`}><i/>{request.status.replace('_',' ')}</span>}</div>
      {query.published&&<div className="success-banner"><Check size={16}/><div><b>Version {request.current_revision} is live for review.</b><span>Send this private link to your client: <a href={`/review/${query.published}`}>{process.env.NEXT_PUBLIC_APP_URL}/review/{query.published}</a></span></div></div>}
      {query.error&&<div className="error-banner">{query.error==='empty'?'Add a client, project, title and at least one deliverable before publishing.':'Could not publish this version. Please try again.'}</div>}
      <form action={saveDraft} className="editor-layout"><input type="hidden" name="id" value={request.id}/>
        <div className="editor-form">
          <section className="form-section"><div className="form-section-head"><span>01</span><div><h2>The project</h2><p>Who is this for, and what are you making?</p></div></div><div className="field-grid">
            <label>Client name<input name="client_name" defaultValue={request.client_name} placeholder="e.g. Rahul Mehta" required/></label>
            <label>Project name<input name="project_name" defaultValue={request.project_name} placeholder="e.g. Product launch film" required/></label>
            <label className="wide-field">Approval title<input name="title" defaultValue={request.title} placeholder="e.g. Launch film · scope approval" required/></label>
            <label className="wide-field">Deliverable description<textarea name="deliverable_description" rows={2} defaultValue={request.deliverable_description} placeholder="A short description of the finished work"/></label>
            <label className="wide-field">Deliverables <span className="label-hint">One per line</span><textarea name="deliverables" rows={4} defaultValue={(request.deliverables||[]).join('\n')} placeholder={'30 second horizontal promotional video\n30 second vertical video'} required/></label>
          </div></section>
          <section className="form-section"><div className="form-section-head"><span>02</span><div><h2>Terms & timing</h2><p>Set expectations before work goes out for review.</p></div></div><div className="field-grid">
            <label>Agreed price<div className="money-field"><select name="currency" defaultValue={request.currency}><option>INR</option><option>USD</option><option>GBP</option><option>EUR</option></select><input name="price_amount" type="number" min="0" step="0.01" defaultValue={request.price_amount||''} placeholder="5,000"/></div></label>
            <label>Included revision rounds<input name="revision_rounds" type="number" min="0" max="30" defaultValue={request.revision_rounds}/></label>
            <label>Delivery date<input name="due_date" type="date" defaultValue={request.due_date||''}/></label>
            <label className="wide-field">Not included <span className="label-hint">One per line</span><textarea name="exclusions" rows={3} defaultValue={(request.exclusions||[]).join('\n')} placeholder={'Voiceover\nPaid stock footage'}/></label>
            <label className="wide-field">Additional notes<textarea name="notes" rows={3} defaultValue={request.notes||''} placeholder="Anything else your client should know"/></label>
          </div></section>
          <div className="editor-actions">{!isNew&&<Link className="button button-quiet" href={`/dashboard/${id}/preview`}>Preview request</Link>}<Link className="button button-quiet" href="/dashboard">Cancel</Link><button className="button button-dark" type="submit">Save draft <Check size={15}/></button></div>
        </div>
        <aside className="editor-aside"><div className="aside-card"><div className="aside-label">PUBLISH CHECK</div><div className="checkline"><Check size={14}/> Client and project identified</div><div className="checkline"><Check size={14}/> Scope written in plain language</div><div className="checkline"><Check size={14}/> Price and rounds confirmed</div><p>You can save this as a draft any time. Publishing creates a versioned client review link.</p>{!isNew&&<button formAction={publishRequest} className="button button-dark publish-button">{request.current_revision?'Publish new version':'Publish for review'} <ArrowUpRight size={15}/></button>}</div>
          {!isNew&&revisions.length>0&&<div className="aside-card history-card"><div className="aside-label"><History size={14}/> VERSION HISTORY</div>{revisions.map(revision=><div className="history-row" key={revision.id}><span>V{revision.revision_number}</span><div><b>{String(revision.snapshot.title||request.title)}</b><small>{new Date(revision.created_at).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'})}</small></div>{revision.revision_number===request.current_revision&&<i>Current</i>}</div>)}</div>}
          <div className="aside-tip"><span>↗</span><p>A client decision is attached to one published version. Editing the brief never changes the history.</p></div>
        </aside>
      </form>
    </section>
  </main>;
}
