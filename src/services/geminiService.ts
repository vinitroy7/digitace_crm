import { GoogleGenAI, Type } from '@google/genai';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const MODEL_NAME = 'gemini-4-hydrogen';

export interface LeadAiContext {
  leadCode: string;
  customerName: string;
  companyName?: string | null;
  serviceInterestedIn?: string | null;
  sourceName: string;
  leadBudget?: string | null;
  estimatedDealValue: string;
  statusName: string;
  priority: string;
  city?: string | null;
  notes?: string | null;
  recentActivities: Array<{ title: string; description?: string | null; createdAt: string }>;
  recentNotes: Array<{ content: string; createdAt: string }>;
}

export async function analyzeLeadWithGemini(lead: LeadAiContext) {
  const ai = getAiClient();
  const prompt = `Analyze this enterprise CRM lead for Digitace Tech Solutions Pvt. Ltd. (IT, software, cloud, and digital marketing services).
Lead Context:
${JSON.stringify(lead, null, 2)}

Provide:
1. score (0 to 100 integer based on budget, deal value, clarity of service requirement, source quality, and engagement history)
2. classification ("Hot", "Warm", or "Cold")
3. summary (2-3 crisp sentences summarizing requirements, company context, and engagement status)
4. nextAction (concrete recommended next step and timing for the sales executive)
5. rationale (short bullet points explaining the score)`;

  const response = await ai.models.generateContent({
    model: MODEL_NAME,
    contents: prompt,
    config: {
      systemInstruction:
        'You are an enterprise B2B sales intelligence analyst for Digitace Tech Solutions Pvt. Ltd. Base all scoring and insights strictly on the provided lead data.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          score: { type: Type.INTEGER, description: 'Lead score from 0 to 100' },
          classification: { type: Type.STRING, description: 'Hot, Warm, or Cold' },
          summary: { type: Type.STRING, description: 'Short summary of customer requirements and communication history' },
          nextAction: { type: Type.STRING, description: 'Best next follow-up action' },
          rationale: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Key reasons supporting the score',
          },
        },
        required: ['score', 'classification', 'summary', 'nextAction', 'rationale'],
      },
    },
  });

  const raw = (response.text ?? '{}').trim();
  const parsed = JSON.parse(raw) as {
    score: number;
    classification: string;
    summary: string;
    nextAction: string;
    rationale: string[];
  };

  return {
    score: Math.max(0, Math.min(100, Number(parsed.score) || 50)),
    classification: ['Hot', 'Warm', 'Cold'].includes(parsed.classification) ? parsed.classification : 'Warm',
    summary: parsed.summary || '',
    nextAction: parsed.nextAction || '',
    rationale: Array.isArray(parsed.rationale) ? parsed.rationale : [],
  };
}

export async function draftFollowupMessageWithGemini(params: {
  channel: 'email' | 'whatsapp';
  lead: LeadAiContext;
  senderName: string;
  goal?: string;
}) {
  const ai = getAiClient();
  const prompt = `Draft a professional ${params.channel === 'email' ? 'B2B follow-up email' : 'WhatsApp business follow-up message'} from ${params.senderName} at Digitace Tech Solutions Pvt. Ltd.
Goal: ${params.goal || 'Move the prospect to the next pipeline milestone / discovery call'}
Lead Context:
${JSON.stringify(params.lead, null, 2)}

Do not invent fake discounts or commitments. Keep it concise, polite, and ready for the sales executive to review and approve before sending.`;

  const response = await ai.models.generateContent({
    model: MODEL_NAME,
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          subject: { type: Type.STRING, description: 'Email subject line (or brief title for WhatsApp)' },
          message: { type: Type.STRING, description: 'Ready-to-review draft message body' },
        },
        required: ['subject', 'message'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as { subject?: string; message?: string };
  return {
    subject: parsed.subject || `Following up on your ${params.lead.serviceInterestedIn || 'enquiry'} — Digitace Tech Solutions`,
    message: parsed.message || '',
  };
}

export async function askSalesAssistantWithGemini(params: {
  question: string;
  userRole: string;
  userName: string;
  accessibleLeadsSummary: Array<Record<string, unknown>>;
  pipelineSummary: Record<string, unknown>;
}) {
  const ai = getAiClient();
  const prompt = `User: ${params.userName} (Role: ${params.userRole})
Question: ${params.question}

Authorized CRM Data Scope (ONLY reference records in this dataset):
Pipeline Summary: ${JSON.stringify(params.pipelineSummary)}
Accessible Leads (${params.accessibleLeadsSummary.length} records):
${JSON.stringify(params.accessibleLeadsSummary, null, 2)}`;

  const response = await ai.models.generateContent({
    model: MODEL_NAME,
    contents: prompt,
    config: {
      systemInstruction:
        'You are the Digitace CRM AI Sales Assistant. Answer concisely using ONLY the authorized leads and pipeline data provided for this user. Never fabricate lead records, revenue numbers, or external facts. Recommend concrete next actions when helpful.',
    },
  });

  return response.text ?? 'Unable to generate a response right now.';
}

export async function analyzeLostLeadsWithGemini(
  lostRecords: Array<{
    leadCode: string;
    serviceInterestedIn: string | null;
    sourceName: string;
    estimatedDealValue: string;
    lostReason: string | null;
    notes: string | null;
  }>
) {
  const ai = getAiClient();
  const prompt = `Analyze these lost leads/deals for Digitace Tech Solutions Pvt. Ltd. and identify recurring loss patterns, weak sources, pricing/objection trends, and concrete process improvements.
Lost Records (${lostRecords.length}):
${JSON.stringify(lostRecords, null, 2)}`;

  const response = await ai.models.generateContent({
    model: MODEL_NAME,
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          executiveSummary: { type: Type.STRING },
          topReasons: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                reason: { type: Type.STRING },
                frequencyNote: { type: Type.STRING },
                impact: { type: Type.STRING },
              },
              required: ['reason', 'frequencyNote', 'impact'],
            },
          },
          recommendations: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ['executiveSummary', 'topReasons', 'recommendations'],
      },
    },
  });

  return JSON.parse((response.text ?? '{}').trim());
}
