class OcrExtra {
  final ValueChanged<String?> onSuccess;
  const OcrExtra({required this.onSuccess});
}

class RegisterPage extends StatelessWidget {
  const RegisterPage({super.key});
  Widget build(BuildContext context) => Column(children: [
    TextButton(
      onPressed: () => context.push(
        '/onboarding',
        // Runs on /onboarding, when it reports success.
        extra: OcrExtra(onSuccess: (reference) {
          Navigator.popUntil(context, ModalRoute.withName('/register'));
          context.push('/activation');
        }),
      ),
      child: Text('a'),
    ),
    TextButton(
      onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => ResultPage(onDone: () => context.go('/activation')))),
      child: Text('b'),
    ),
    TextButton(onPressed: () => context.push('/onboarding').then((_) => context.go('/activation')), child: Text('c')),
  ]);
}
class OnboardingPage extends StatelessWidget { const OnboardingPage({super.key}); Widget build(BuildContext c) => Container(); }
class ActivationPage extends StatelessWidget { const ActivationPage({super.key}); Widget build(BuildContext c) => Container(); }
class ResultPage extends StatelessWidget {
  final VoidCallback onDone;
  const ResultPage({super.key, required this.onDone});
  Widget build(BuildContext c) => TextButton(onPressed: onDone, child: Text('done'));
}
