import { withClinicAccess } from '@/lib/api-access';
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { consumeMonthlyLimit } from '@/lib/rate-limit';
import { ApiError } from '@/lib/api-error';
import {
  getSOAPPrompt,
  getICDPrompt,
  getDrugInteractionPrompt,
  getRxTemplatePrompt,
  getFollowupPrompt,
  SYSTEM_INSTRUCTION
} from '@/lib/ai/clinical-prompts';
import {
  getFallbackICDCodes,
  getFallbackRxTemplates,
  checkFallbackDrugInteractions,
  generateFallbackSOAP,
  generateFallbackFollowup
} from '@/lib/ai/fallback-knowledge';

async function handlePOST(req: Request) {
  try {
    const session = await auth();
    const user = session?.user;
    if (!user || user.role !== 'DOCTOR') {
      return NextResponse.json({ error: 'Unauthorized. Doctor access required.' }, { status: 401 });
    }

    const body = await req.json();
    const { action, context, allowExternalAI } = body;
    if (process.env.ENABLE_CLINICAL_AI !== 'true') return NextResponse.json({ error: 'Clinical AI is disabled. Continue using the prescription pad; your administrator can enable this optional service after review.' }, { status: 503 });
    if (!context || typeof context !== 'object' || JSON.stringify(context).length > 20000) return NextResponse.json({ error: 'Invalid or oversized clinical context.' }, { status: 400 });

    if (!action || !context) {
      return NextResponse.json({ error: 'Missing action or context' }, { status: 400 });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    const useFallback = !apiKey;
    if (!useFallback && allowExternalAI !== true) return NextResponse.json({ error: 'Confirm permission before sending clinical context to the configured AI provider.' }, { status: 400 });
    if (!useFallback && !/^[a-zA-Z0-9._-]+$/.test(process.env.GEMINI_MODEL || '')) return NextResponse.json({ error: 'An administrator must configure a supported AI model before using this service.' }, { status: 503 });
    const allowance = Number(process.env.AI_REQUESTS_PER_CLINIC_MONTH || 500);
    if (!Number.isSafeInteger(allowance) || allowance < 1) return NextResponse.json({ error: 'Clinical AI allowance is not configured.' }, { status: 503 });
    await consumeMonthlyLimit(`clinical-ai:${user.clinicId}`, allowance);

    // Handle Fallback Mode
    if (useFallback) {
      if (action !== 'soap_notes') return NextResponse.json({ error: 'Only a draft note template is available without a configured provider. Reference-based clinical recommendations are unavailable.' }, { status: 503 });

      let result;
      switch (action) {
        case 'soap_notes':
          result = {
            subjective: context.chiefComplaints || 'Not recorded',
            objective: context.vitals ? JSON.stringify(context.vitals) : 'Not recorded',
            assessment: context.diagnosis || 'Pending',
            plan: 'Not recorded — clinician to complete',
            formattedString: generateFallbackSOAP(context)
          };
          break;
        case 'icd_codes':
          result = { codes: getFallbackICDCodes(context.diagnosis || '') };
          break;
        case 'drug_interactions':
          const meds = context.medicines?.map((m: any) => typeof m === 'string' ? m : m.name) || [];
          const interactions = checkFallbackDrugInteractions(meds, context.allergies || []);
          result = {
            interactions,
            summary: interactions.length > 0 ? 'Potential interactions found.' : 'No matches in this limited reference list. This does not establish medication safety.'
          };
          break;
        case 'rx_templates':
          result = { medicines: getFallbackRxTemplates(context.diagnosis || '') };
          break;
        case 'followup':
          result = {
            suggestedTimeframe: generateFallbackFollowup(context.diagnosis || ''),
            monitoringParameters: ['Vitals', 'Symptom progression'],
            reasoning: 'Standard protocol based on diagnosis.'
          };
          break;
        default:
          return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
      }

      return NextResponse.json({ result, source: 'fallback' });
    }

    // Handle Gemini API Mode
    let prompt = '';
    switch (action) {
      case 'soap_notes':
        prompt = getSOAPPrompt(context);
        break;
      case 'icd_codes':
        prompt = getICDPrompt(context.diagnosis || '');
        break;
      case 'drug_interactions':
        const meds = context.medicines?.map((m: any) => typeof m === 'string' ? m : m.name) || [];
        prompt = getDrugInteractionPrompt(meds, context.allergies || []);
        break;
      case 'rx_templates':
        prompt = getRxTemplatePrompt(context.diagnosis || '');
        break;
      case 'followup':
        prompt = getFollowupPrompt(context.diagnosis || '', context);
        break;
      default:
        return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
    }

    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${process.env.GEMINI_MODEL}:generateContent`;
    
    const geminiBody = {
      system_instruction: {
        parts: { text: SYSTEM_INSTRUCTION }
      },
      contents: [
        { parts: [{ text: prompt }] }
      ],
      generationConfig: {
        response_mime_type: "application/json",
      }
    };

    const response = await fetch(geminiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify(geminiBody)
    });

    if (!response.ok) {
      const errText = await response.text();
      console.error('Gemini API Error:', errText);
      if (response.status === 429) {
        return NextResponse.json({ error: 'AI Rate limit exceeded. Please try again later.' }, { status: 429 });
      }
      return NextResponse.json({ error: 'Failed to generate AI response' }, { status: 500 });
    }

    const data = await response.json();
    const responseText = data.candidates?.[0]?.content?.parts?.[0]?.text;
    
    if (!responseText) {
      return NextResponse.json({ error: 'Empty AI response' }, { status: 500 });
    }

    try {
      const parsedResult = JSON.parse(responseText);
      return NextResponse.json({ result: parsedResult, source: 'gemini' });
    } catch (parseError) {
      console.error('Failed to parse Gemini JSON output:', responseText);
      return NextResponse.json({ error: 'Invalid AI response format' }, { status: 500 });
    }

  } catch (error: any) {
    if (error instanceof ApiError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('AI Clinical Assist Error:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}

export const POST = withClinicAccess('ai/clinical-assist', handlePOST);
