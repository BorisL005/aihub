package dev.aihub.llm;

import java.time.Duration;
import org.springframework.ai.openai.http.okhttp.OpenAiHttpClientBuilderCustomizer;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.resilience.annotation.EnableResilientMethods;

@Configuration
@EnableConfigurationProperties(LlmProperties.class)
@EnableResilientMethods
public class LlmConfig {

    // Notes for dev: "Budget 30 seconds end to end for the ingest request. On timeout, fall
    // through to AC-8." Leaves headroom under that budget for the rest of the request (ownership
    // check, insert, llm_calls write) rather than spending the full 30s in the HTTP call alone.
    private static final Duration MODEL_CALL_TIMEOUT = Duration.ofSeconds(25);

    /**
     * Review finding: Spring AI 2.0's OpenAI integration does not build its client from Spring's
     * {@code RestClient} at all - it uses the OpenAI SDK's own OkHttp-based client, customized
     * through this interface. A {@code RestClientCustomizer} (what this bean used to be) is
     * inert for it; worse, being a general Spring Boot hook, it would have retimed every
     * other auto-configured {@code RestClient.Builder} in the app too. This customizer reaches
     * only the OpenAI client {@link ModelRegistry} calls through, and nothing else.
     */
    @Bean
    OpenAiHttpClientBuilderCustomizer aihubModelCallTimeoutCustomizer() {
        return builder -> builder.timeout(MODEL_CALL_TIMEOUT);
    }
}
