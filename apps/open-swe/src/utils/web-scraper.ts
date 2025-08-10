import puppeteer from 'puppeteer';
import TurndownService from 'turndown';
import { createLogger, LogLevel } from './logger.js';

const logger = createLogger(LogLevel.INFO, 'WebScraper');

export interface ScrapedDocument {
  pageContent: string;
  metadata: {
    url: string;
    title?: string;
    description?: string;
  };
}

export class OpenSourceWebScraper {
  private turndownService: TurndownService;

  constructor() {
    this.turndownService = new TurndownService({
      headingStyle: 'atx',
      codeBlockStyle: 'fenced',
    });

    // Configure turndown to handle common HTML elements better
    this.turndownService.addRule('removeScript', {
      filter: ['script', 'style', 'noscript'],
      replacement: () => '',
    });

    this.turndownService.addRule('preserveLinks', {
      filter: 'a',
      replacement: (content, node: any) => {
        const href = node.getAttribute ? node.getAttribute('href') : null;
        return href ? `[${content}](${href})` : content;
      },
    });
  }

  async scrapeUrl(url: string): Promise<ScrapedDocument> {
    let browser;
    try {
      logger.info('Starting web scraping', { url });

      // Launch browser with minimal configuration
      browser = await puppeteer.launch({
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-accelerated-2d-canvas',
          '--no-first-run',
          '--no-zygote',
          '--disable-gpu',
        ],
      });

      const page = await browser.newPage();
      
      // Set user agent to avoid blocking
      await page.setUserAgent(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
      );

      // Set viewport
      await page.setViewport({ width: 1920, height: 1080 });

      // Navigate to the page with timeout
      await page.goto(url, {
        waitUntil: 'networkidle2',
        timeout: 30000,
      });

      // Wait a bit for dynamic content to load
      await new Promise(resolve => setTimeout(resolve, 2000));

      // Get page content and metadata
      const html = await page.content();
      const title = await page.title();
      const description = await page.$eval('meta[name="description"]', (el: any) => el.content).catch(() => '');

      const pageData = {
        html,
        title,
        description,
      };

      // Convert HTML to Markdown
      const markdown = this.turndownService.turndown(pageData.html);

      // Clean up the markdown
      const cleanedMarkdown = this.cleanMarkdown(markdown);

      logger.info('Web scraping completed successfully', { 
        url, 
        contentLength: cleanedMarkdown.length 
      });

      return {
        pageContent: cleanedMarkdown,
        metadata: {
          url,
          title: pageData.title,
          description: pageData.description,
        },
      };

    } catch (error) {
      logger.error('Web scraping failed', { url, error });
      throw new Error(`Failed to scrape URL ${url}: ${error instanceof Error ? error.message : 'Unknown error'}`);
    } finally {
      if (browser) {
        await browser.close();
      }
    }
  }

  private cleanMarkdown(markdown: string): string {
    return markdown
      // Remove excessive whitespace
      .replace(/\n{3,}/g, '\n\n')
      // Remove empty links
      .replace(/\[\]\([^)]*\)/g, '')
      // Remove standalone brackets
      .replace(/^\[\]$/gm, '')
      // Trim each line
      .split('\n')
      .map(line => line.trim())
      .join('\n')
      // Remove leading/trailing whitespace
      .trim();
  }
}

// Singleton instance
let scraperInstance: OpenSourceWebScraper | null = null;

export function getWebScraper(): OpenSourceWebScraper {
  if (!scraperInstance) {
    scraperInstance = new OpenSourceWebScraper();
  }
  return scraperInstance;
}

// Document loader compatible with LangChain pattern
export class OpenSourceWebLoader {
  constructor(private url: string) {}

  async load(): Promise<ScrapedDocument[]> {
    const scraper = getWebScraper();
    const document = await scraper.scrapeUrl(this.url);
    return [document];
  }
}
