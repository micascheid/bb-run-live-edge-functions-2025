import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.29.0"

// Define type for the in-season harvest data
interface InSeasonHarvest {
  id?: number;
  catch_year: number;
  district_name: '321 - Ugashik' | '322 - Egegik' | '324 - Naknek-Kvichak' | '325 - Nushagak' | '326 - Togiak';
  species_desc: 'Sockeye' | 'Chinook' | 'Chum' | 'Coho' | 'Pink';
  count: number;
  deliveries: number;
  created_at?: string;
}

// Define query parameters for reading in-season harvest data
interface HarvestQueryParams {
  catch_year?: number;
  district_name?: '321 - Ugashik' | '322 - Egegik' | '324 - Naknek-Kvichak' | '325 - Nushagak' | '326 - Togiak';
  species_desc?: 'Sockeye' | 'Chinook' | 'Chum' | 'Coho' | 'Pink';
  limit?: number;
  offset?: number;
}

// Define batch response type
interface BatchResponse {
  success: boolean;
  total_processed: number;
  successful: number;
  failed: number;
  errors?: Array<{index: number, error: string}>;
  data?: any[];
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    // Create Supabase client
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
    const supabase = createClient(supabaseUrl, supabaseAnonKey)

    const url = new URL(req.url)
    const path = url.pathname.split('/').pop()

    // Determine operation based on HTTP method and path
    if (req.method === 'POST' && path === 'create') {
      // Create operation - handle both single and batch modes
      const requestData = await req.json()
      
      // Determine if this is a batch request or single record
      const records: InSeasonHarvest[] = Array.isArray(requestData) ? requestData : [requestData]
      
      // Validate all records
      const validationErrors: Array<{ index: number, error: string }> = []
      
      records.forEach((data, index) => {
        if (!data.catch_year || !data.district_name || !data.species_desc || data.count === undefined || data.deliveries === undefined) {
          validationErrors.push({
            index,
            error: 'Missing required fields'
          })
        }
      })
      
      // If there are validation errors, return them
      if (validationErrors.length > 0) {
        const response: BatchResponse = {
          success: false,
          total_processed: records.length,
          successful: 0,
          failed: records.length,
          errors: validationErrors
        }
        
        return new Response(
          JSON.stringify(response),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      // Insert all records in a single operation
      const { data: result, error } = await supabase
        .from('in_season_harvest')
        .insert(records)
        .select()

      if (error) {
        const response: BatchResponse = {
          success: false,
          total_processed: records.length,
          successful: 0,
          failed: records.length,
          errors: [{ index: -1, error: error.message }]
        }
        
        return new Response(
          JSON.stringify(response),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      // Prepare a successful response
      const response: BatchResponse = {
        success: true,
        total_processed: records.length,
        successful: records.length,
        failed: 0,
        data: result
      }

      return new Response(
        JSON.stringify(response),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    } 
    else if (req.method === 'GET' && path === 'read') {
      // Read operation
      const params = Object.fromEntries(url.searchParams) as unknown as HarvestQueryParams
      
      // Build query
      let query = supabase.from('in_season_harvest').select('*')
      
      // Apply filters
      if (params.catch_year) {
        query = query.eq('catch_year', params.catch_year)
      }
      
      if (params.district_name) {
        query = query.eq('district_name', params.district_name)
      }
      
      if (params.species_desc) {
        query = query.eq('species_desc', params.species_desc)
      }
      
      // Apply pagination
      if (params.limit) {
        query = query.limit(parseInt(params.limit.toString()))
      }
      
      if (params.offset) {
        query = query.offset(parseInt(params.offset.toString()))
      }
      
      // Execute query
      const { data, error } = await query
      
      if (error) {
        return new Response(
          JSON.stringify({ error: error.message }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }
      
      return new Response(
        JSON.stringify(data),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    } 
    else if (req.method === 'PUT' && path === 'update') {
      // Update operation - handle both single and batch modes
      const requestData = await req.json()
      
      // Determine if this is a batch request or single record
      const records: InSeasonHarvest[] = Array.isArray(requestData) ? requestData : [requestData]
      
      // Validate all records have IDs
      const validationErrors: Array<{ index: number, error: string }> = []
      
      records.forEach((data, index) => {
        if (!data.id) {
          validationErrors.push({
            index,
            error: 'Missing ID field for update'
          })
        }
      })
      
      // If there are validation errors, return them
      if (validationErrors.length > 0) {
        const response: BatchResponse = {
          success: false,
          total_processed: records.length,
          successful: 0,
          failed: validationErrors.length,
          errors: validationErrors
        }
        
        return new Response(
          JSON.stringify(response),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      // We need to process updates one by one since Supabase doesn't support bulk updates with different criteria
      const results: any[] = []
      const errors: Array<{ index: number, error: string }> = []
      
      // Process each record
      for (let i = 0; i < records.length; i++) {
        const record = records[i]
        const { data: result, error } = await supabase
          .from('in_season_harvest')
          .update(record)
          .eq('id', record.id)
          .select()
        
        if (error) {
          errors.push({ index: i, error: error.message })
        } else if (result) {
          results.push(...result)
        }
      }
      
      // Prepare response
      const response: BatchResponse = {
        success: errors.length === 0,
        total_processed: records.length,
        successful: records.length - errors.length,
        failed: errors.length,
        data: results
      }
      
      if (errors.length > 0) {
        response.errors = errors
      }
      
      return new Response(
        JSON.stringify(response),
        { 
          status: errors.length > 0 ? 207 : 200, // Use 207 Multi-Status for partial success
          headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
        }
      )
    } 
    else if (req.method === 'DELETE' && path === 'truncate') {
      // Operation to delete all records from the in_season_harvest table
      // Require confirmation from the request
      const { confirmation } = await req.json() as { confirmation: string }
      
      if (confirmation !== 'DELETE_ALL_RECORDS') {
        return new Response(
          JSON.stringify({ 
            error: 'Invalid confirmation', 
            message: 'To delete all records, please provide the confirmation code "DELETE_ALL_RECORDS"' 
          }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }
      
      // Delete all records from the table
      const { error, count } = await supabase
        .from('in_season_harvest')
        .delete()
        .neq('id', 0) // This will match all records since ID is always > 0
        
      if (error) {
        return new Response(
          JSON.stringify({ 
            success: false,
            error: error.message 
          }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }
      
      return new Response(
        JSON.stringify({ 
          success: true,
          message: 'All records have been deleted from the in_season_harvest table',
          count: count ?? 'unknown'
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }
    else {
      return new Response(
        JSON.stringify({ error: 'Not found' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }
  } catch (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
}) 