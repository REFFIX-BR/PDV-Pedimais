/**
 * Arquivo: API/NETCORE/Services/BrazilTime.cs
 * Objetivo: converte o instante gravado no servidor para o relógio de Brasília.
 * Entradas esperadas: DateTimeOffset em UTC. O contêiner da API fica em UTC.
 */
namespace HORUSPDV_API.Services;

public static class BrazilTime
{
    private static readonly TimeZoneInfo Zone = ResolveZone();

    public static DateTimeOffset ToBrazil(DateTimeOffset value)
        => TimeZoneInfo.ConvertTime(value, Zone);

    private static TimeZoneInfo ResolveZone()
    {
        try
        {
            return TimeZoneInfo.FindSystemTimeZoneById("America/Sao_Paulo");
        }
        catch (TimeZoneNotFoundException)
        {
            return TimeZoneInfo.FindSystemTimeZoneById("E. South America Standard Time");
        }
    }
}
