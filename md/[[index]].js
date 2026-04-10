import TurndownService from 'turndown';

/**
 * Constructs the upstream URL by appending the request path (without the '/md' prefix)
 * to the configured upstream base URL.
 * 
 * @param {string} requestUrl - The original request URL string.
 * @param {string} upstreamBaseStr - The base URL string of the upstream server.
 * @returns {string} The fully constructed upstream URL.
 */
function buildUpstreamUrl(requestUrl, upstreamBaseStr) {
    const reqUrl = new URL(requestUrl);
    let path = reqUrl.pathname;
    
    // Remove the '/md' prefix from the path if it exists
    if (path.startsWith('/md')) {
        path = path.substring(3); // Remove the first 3 characters ("/md")
    }
    
    // Ensure the remaining path is properly formatted with a leading slash
    if (path !== '' && !path.startsWith('/')) {
        path = '/' + path;
    }

    const upstreamUrl = new URL(upstreamBaseStr);
    
    // Append the modified path to the upstream's existing path
    let upstreamPath = upstreamUrl.pathname;
    if (upstreamPath.endsWith('/')) {
        upstreamPath = upstreamPath.slice(0, -1); // Remove trailing slash to avoid double slashes
    }
    
    upstreamUrl.pathname = upstreamPath + path;
    
    // Preserve the original query parameters
    upstreamUrl.search = reqUrl.search;
    
    return upstreamUrl.toString();
}

/**
 * Converts HTML string content to Markdown format.
 * 
 * @param {string} htmlContent - The raw HTML content.
 * @returns {string} The converted Markdown content.
 */
function convertHtmlToMarkdown(htmlContent) {
    const turndownService = new TurndownService({
        codeBlockStyle: 'fenced' // Markdown 的代码块使用 ``` 来包裹
    });
    
    // 忽略掉 <script> 和 <head> 标签内的所有内容
    turndownService.remove(['script', 'head']);
    
    return turndownService.turndown(htmlContent);
}

/**
 * Main request handler.
 * Forwards the request to the upstream server, follows redirects,
 * and converts HTML responses to Markdown while preserving the HTTP status code.
 * 
 * @param {Request} req - The standard Web API Request object.
 * @returns {Promise<Response>} A Promise resolving to a Web API Response object.
 */
export async function onRequest(req) {
    const startTime = Date.now();
    const logData = {
        method: req.method,
        originalUrl: req.url,
        targetUrl: null,
        status: 0,
        durationMs: 0,
        convertedToMarkdown: false,
        originalBytes: 0,
        finalBytes: 0,
        error: null
    };

    const logAndReturn = (response) => {
        logData.durationMs = Date.now() - startTime;
        logData.status = response.status;
        console.log(JSON.stringify(logData));
        return response;
    };

    // 1. Retrieve the upstream base URL from the environment variables
    const upstreamBaseStr = process.env.HTML2MD_UPSTREAM;
    if (!upstreamBaseStr) {
        logData.error = 'Missing HTML2MD_UPSTREAM';
        return logAndReturn(new Response('Configuration Error: HTML2MD_UPSTREAM environment variable is missing.', { 
            status: 500 
        }));
    }

    try {
        // 2. Build the target URL for forwarding
        const targetUrl = buildUpstreamUrl(req.url, upstreamBaseStr);
        logData.targetUrl = targetUrl;

        // 3. Prepare the headers for the upstream request
        const upstreamHeaders = new Headers(req.headers);
        // Remove the Host header so the fetch API automatically sets the correct one for the target URL
        upstreamHeaders.delete('host');

        // 4. Forward the request to the upstream server
        // The 'redirect: follow' option ensures that 302 redirects are automatically followed
        const fetchOptions = {
            method: req.method,
            headers: upstreamHeaders,
            redirect: 'follow',
        };

        // Forward the body if the request method allows it
        if (req.method !== 'GET' && req.method !== 'HEAD' && req.body) {
            fetchOptions.body = req.body;
            // Node.js 18+ fetch requires 'duplex: half' when sending a ReadableStream body
            fetchOptions.duplex = 'half';
        }

        const upstreamResponse = await fetch(targetUrl, fetchOptions);

        // 5. Check the Content-Type of the response
        const contentType = upstreamResponse.headers.get('content-type') || '';

        // If the response is HTML, convert it to Markdown
        // This applies to any HTTP status code (including 4xx and 5xx)
        if (contentType.includes('text/html')) {
            const htmlText = await upstreamResponse.text();
            const markdownText = convertHtmlToMarkdown(htmlText);

            // Calculate byte size before and after conversion
            const encoder = new TextEncoder();
            logData.convertedToMarkdown = true;
            logData.originalBytes = encoder.encode(htmlText).length;
            logData.finalBytes = encoder.encode(markdownText).length;

            // Create new headers for the modified response
            const responseHeaders = new Headers(upstreamResponse.headers);
            responseHeaders.set('content-type', 'text/markdown; charset=utf-8');
            // Remove Content-Length as the payload size has changed
            responseHeaders.delete('content-length');
            responseHeaders.delete('content-encoding');

            // Return the new response with the converted Markdown, keeping the original status code
            return logAndReturn(new Response(markdownText, {
                status: upstreamResponse.status,
                statusText: upstreamResponse.statusText,
                headers: responseHeaders,
            }));
        }

        // 6. If the response is not HTML, return it directly without modification
        logData.originalBytes = parseInt(upstreamResponse.headers.get('content-length') || '0', 10);
        logData.finalBytes = logData.originalBytes;

        return logAndReturn(upstreamResponse);

    } catch (error) {
        // Log the error and return a generic 500 response
        logData.error = error.message;
        console.error('Error processing the request:', error);
        return logAndReturn(new Response('Internal Server Error', { status: 500 }));
    }
}
