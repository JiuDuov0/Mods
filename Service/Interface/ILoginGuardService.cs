namespace Service.Interface
{
    public interface ILoginGuardService
    {
        (long Count, string Marker) BeginAttempt(string account);
        void CompleteSuccess(string account, (long Count, string Marker) attempt);
    }
}
